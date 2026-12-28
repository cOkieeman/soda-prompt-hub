from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from threading import Event

import pytest

import prompt_hub.windows_worker_core as worker_core
from prompt_hub.desktop_connection import connection_summary
from prompt_hub.remote_nodes import RemoteNodeError, RemoteNodeStore
from prompt_hub.windows_worker import (
    LoraRootConfig,
    ModelRootConfig,
    WindowsWorker,
    WorkerConfig,
    WorkerError,
)
from prompt_hub.windows_worker_core import ComfyUIClient


@pytest.fixture
def connection_store(tmp_path):
    store = RemoteNodeStore(tmp_path / "nodes")
    store.initialize()
    mount = tmp_path / "share"
    mount.mkdir()
    store.save_node(
        "compute-5060ti",
        {
            "role": "compute_5060ti",
            "enabled": True,
            "host": "windows",
            "smb_mount": str(mount),
            "label": "测试计算机",
        },
    )
    store.prepare_bridge("compute-5060ti")
    return store, mount / "prompt-hub"


def heartbeat(**overrides):
    return {
        "format": "soda-worker-heartbeat-v1",
        "running": True,
        "checked_at": datetime.now(UTC).isoformat(),
        "role": "compute_5060ti",
        "worker_version": "1.1.0",
        "release_channel": "stable",
        "protocol_version": "soda-compute-bridge-v2",
        "comfyui_reachable": True,
        **overrides,
    }


# The "two minutes ahead" timestamp is created when the test runs rather than when
# pytest collects the parameters: a collected value drifts with the suite runtime.
_FUTURE_TIMESTAMP = object()


@pytest.mark.parametrize(
    ("changes", "state"),
    [
        ({}, "connected"),
        ({"running": False}, "stopped"),
        ({"comfyui_reachable": False}, "compute_unavailable"),
        ({"protocol_version": "wrong"}, "incompatible"),
        ({"checked_at": "invalid"}, "stale"),
        ({"checked_at": (datetime.now(UTC) - timedelta(minutes=2)).isoformat()}, "stale"),
        ({"checked_at": _FUTURE_TIMESTAMP}, "stale"),
    ],
)
def test_connection_only_reports_fresh_live_worker(connection_store, changes, state):
    store, bridge = connection_store
    if changes.get("checked_at") is _FUTURE_TIMESTAMP:
        # Must be computed here. `connection_summary` treats a heartbeat as stale only
        # when it is more than 15s in the future, so a timestamp captured at collection
        # time lands in the "0~15s ahead" window on slow machines and this stale case
        # would read as connected.
        changes = {
            **changes,
            "checked_at": (datetime.now(UTC) + timedelta(minutes=2)).isoformat(),
        }
    (bridge / "worker-heartbeat.json").write_text(json.dumps(heartbeat(**changes)))
    result = connection_summary(store)
    assert result["state"] == state
    assert result["can_compute"] is (state == "connected")


def test_old_self_test_is_not_live_connection(connection_store):
    store, bridge = connection_store
    (bridge / "worker-status.json").write_text(json.dumps({"status": "ready"}))
    assert connection_summary(store)["state"] == "unconfirmed"
    bridge.rename(bridge.with_name("disconnected"))
    assert connection_summary(store)["state"] == "mount_ready_bridge_unprepared"


def test_no_device_is_valid_local_only_state(tmp_path):
    store = RemoteNodeStore(tmp_path)
    assert connection_summary(store)["state"] == "not_configured"


def test_worker_emits_live_and_stopped_heartbeats(tmp_path, monkeypatch):
    monkeypatch.setattr(ComfyUIClient, "system_stats", lambda _: {})
    worker = WindowsWorker(
        WorkerConfig(
            bridge_root=tmp_path, comfyui_url="http://127.0.0.1:8188", worker_id="test-worker"
        )
    )
    worker.write_heartbeat()
    path = tmp_path / "worker-heartbeat.json"
    assert json.loads(path.read_text())["comfyui_reachable"] is True
    worker.write_heartbeat(running=False)
    assert json.loads(path.read_text())["running"] is False


def test_worker_heartbeat_runs_during_recovery_and_stops_on_exit(tmp_path, monkeypatch):
    worker = WindowsWorker(
        WorkerConfig(
            bridge_root=tmp_path, comfyui_url="http://127.0.0.1:8188", worker_id="test-worker"
        )
    )
    live = Event()
    writes = []

    def write(*, running=True):
        writes.append(running)
        live.set()

    def recover():
        assert live.wait(2)
        raise KeyboardInterrupt

    monkeypatch.setattr(worker, "write_heartbeat", write)
    monkeypatch.setattr(worker, "recover_processing", recover)
    with pytest.raises(KeyboardInterrupt):
        worker.run_forever()
    assert writes == [True, False]


@pytest.fixture
def catalog_worker(connection_store, tmp_path):
    store, bridge = connection_store
    loras = tmp_path / "loras"
    models = tmp_path / "models"
    loras.mkdir()
    models.mkdir()
    worker = WindowsWorker(
        WorkerConfig(
            bridge_root=bridge,
            comfyui_url="http://user:private-test@127.0.0.1:8188",
            worker_id="test-worker",
            lora_roots=(LoraRootConfig("styles", loras),),
            model_roots=(ModelRootConfig("base", "checkpoint", models),),
        )
    )
    return store, bridge, worker


def test_live_worker_advertises_both_catalogs_without_scanning(catalog_worker, monkeypatch):
    store, bridge, worker = catalog_worker
    status = bridge / "worker-status.json"
    calls = []

    def stats(_client):
        calls.append(1)
        return {
            "system": {"argv": ["private-test"], "comfyui_version": "1.0"},
            "devices": [{"name": "GPU", "vram_free": 42}],
        }

    def no_walk(*_args, **_kwargs):
        pytest.fail("Heartbeat must not enumerate models")

    monkeypatch.setattr(ComfyUIClient, "system_stats", stats)
    monkeypatch.setattr(type(bridge), "rglob", no_walk)
    worker.write_heartbeat()
    first = status.read_text(encoding="utf-8")
    assert "private-test" not in first
    data = json.loads(first)
    assert data["system_stats"]["devices"][0]["name"] == "GPU"
    assert data["system_stats"]["system"]["comfyui_version"] == "1.0"
    assert data["status"] == "ready"
    assert data["lora_roots"] == [{"root_id": "styles", "exists": True}]
    assert data["model_roots"][0]["root_id"] == "base"
    assert "model_count" not in data["model_roots"][0]
    worker.write_heartbeat()
    assert len(calls) == 2
    assert status.read_text(encoding="utf-8") == first
    for submit, key, expected in [
        (store.submit_lora_catalog_snapshot, "lora_roots", "styles"),
        (store.submit_model_catalog_snapshot, "model_roots", "base"),
    ]:
        task = submit("compute-5060ti")
        payload = json.loads((bridge / "outbox" / f"{task['task_id']}.json").read_bytes())
        assert payload["payload"][key] == [expected]
    worker.write_heartbeat(running=False)
    with pytest.raises(RemoteNodeError, match="停止"):
        store.submit_model_catalog_snapshot("compute-5060ti")


def test_catalog_recovers_when_comfy_or_disk_arrives_late(catalog_worker, monkeypatch):
    store, bridge, worker = catalog_worker
    status = bridge / "worker-status.json"
    status.write_text('{"status":"ready","capabilities":["old"]}', encoding="utf-8")

    def offline(_client):
        raise WorkerError

    monkeypatch.setattr(ComfyUIClient, "system_stats", offline)
    worker.write_heartbeat()
    assert not store.diagnostics("compute-5060ti")["worker_ready"]
    with pytest.raises(RemoteNodeError, match="ComfyUI"):
        store.submit_lora_catalog_snapshot("compute-5060ti")
    # Model snapshots only read the configured directories.
    assert store.submit_model_catalog_snapshot("compute-5060ti")["task_id"]
    monkeypatch.setattr(ComfyUIClient, "system_stats", lambda _: {})
    loras = worker.config.lora_roots[0].path
    loras.rmdir()
    worker.write_heartbeat()
    assert store.diagnostics("compute-5060ti")["worker_ready"]
    with pytest.raises(RemoteNodeError, match="目录"):
        store.submit_lora_catalog_snapshot("compute-5060ti")
    loras.mkdir()
    worker.write_heartbeat()
    assert store.submit_lora_catalog_snapshot("compute-5060ti")["task_id"]
    for corrupt in (False, True):
        if corrupt:
            status.write_text("{}", encoding="utf-8")
        else:
            status.unlink()
        worker.write_heartbeat()
        assert store.diagnostics("compute-5060ti")["worker_ready"]


def test_catalog_write_failure_does_not_stop_heartbeat(catalog_worker, monkeypatch):
    store, bridge, worker = catalog_worker
    monkeypatch.setattr(ComfyUIClient, "system_stats", lambda _: {})
    original = worker_core._write_json  # noqa: SLF001

    def locked(path, value):
        if path.name == "worker-status.json":
            raise PermissionError
        original(path, value)

    with monkeypatch.context() as patch:
        patch.setattr(worker_core, "_write_json", locked)
        worker.write_heartbeat()
    assert connection_summary(store)["can_compute"]
    assert not (bridge / "worker-status.json").exists()
    worker.write_heartbeat()
    assert store.diagnostics("compute-5060ti")["worker_ready"]
