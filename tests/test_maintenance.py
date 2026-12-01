from __future__ import annotations

import json
import sqlite3
import subprocess
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from prompt_hub import maintenance
from prompt_hub.api import create_app
from prompt_hub.config import Settings
from prompt_hub.creative import CreativeStore
from prompt_hub.database import PromptDatabase
from prompt_hub.embedding_index import EmbeddingIndexStore
from prompt_hub.gallery import GalleryStore
from prompt_hub.local_sources import mapped_source_path, save_local_source_mapping
from prompt_hub.maintenance import BackupManager, MaintenanceError, doctor, verify_backup
from prompt_hub.studio_store import StudioStore


def test_backup_git_uses_runtime_path_without_console(settings, tmp_path, monkeypatch) -> None:
    _seed_backup_roots(settings)
    (settings.git_sources_root / "sample").mkdir()
    monkeypatch.setattr(maintenance.shutil, "which", lambda _name: "C:/runtime/git.exe")
    calls = []

    def run(command, **kwargs):
        calls.append((command, kwargs))
        assert command[0] == "C:/runtime/git.exe"
        assert "creationflags" in kwargs
        return subprocess.CompletedProcess(command, 0, "abc123\n", "")

    monkeypatch.setattr(maintenance.subprocess, "run", run)
    result = BackupManager(settings).create(tmp_path / "backup")
    assert result["ok"]
    assert result["manifest"]["git_sources"][0]["revision"] == "abc123"
    assert len(calls) == 1


@pytest.mark.parametrize("failure", [FileNotFoundError(), subprocess.TimeoutExpired("git", 10)])
def test_backup_survives_unavailable_git_metadata(settings, tmp_path, monkeypatch, failure) -> None:
    _seed_backup_roots(settings)
    (settings.git_sources_root / "sample").mkdir()

    def run(*_args, **_kwargs):
        raise failure

    monkeypatch.setattr(maintenance.subprocess, "run", run)
    result = BackupManager(settings).create(tmp_path / "backup")
    assert result["ok"]
    assert result["manifest"]["git_sources"][0]["revision"] == "unavailable"
    assert result["manifest"]["git_sources"][0]["warning"]
    assert verify_backup(tmp_path / "backup")["ok"]


def test_database_snapshots_close_connections_before_windows_file_operations(
    settings,
    tmp_path,
    monkeypatch,
) -> None:
    """SQLite context managers do not close handles, which breaks rename on Windows."""
    _seed_backup_roots(settings)
    real_connect = sqlite3.connect
    wrappers = []

    class TrackingConnection(sqlite3.Connection):
        closed = False

        def close(self):
            self.closed = True
            super().close()

    def tracking_connect(*args, **kwargs):
        connection = real_connect(*args, factory=TrackingConnection, **kwargs)
        wrappers.append(connection)
        return connection

    monkeypatch.setattr(maintenance.sqlite3, "connect", tracking_connect)
    payload = tmp_path / "payload"
    try:
        reports = BackupManager(settings)._snapshot_databases(payload)  # noqa: SLF001
        assert len(reports) == 2
        assert wrappers
        assert all(wrapper.closed for wrapper in wrappers)
    finally:
        for wrapper in wrappers:
            if not wrapper.closed:
                wrapper.close()


def _seed_backup_roots(settings) -> dict[str, str]:
    PromptDatabase(settings.database_path).initialize()
    private_file = settings.library_root / "private" / "notes" / "soda.txt"
    private_file.parent.mkdir(parents=True, exist_ok=True)
    private_file.write_text("personal note", encoding="utf-8")
    remote_nodes = settings.remote_nodes_root / "nodes.json"
    remote_nodes.write_text(
        json.dumps({"format": "soda-remote-nodes-v1", "nodes": []}),
        encoding="utf-8",
    )
    remote_catalog = settings.remote_nodes_root / "lora-catalog" / "catalog.json"
    remote_catalog.parent.mkdir(parents=True)
    remote_catalog.write_text('{"count":1}', encoding="utf-8")
    remote_preview = settings.remote_nodes_root / "lora-previews" / "cache" / "000.png"
    remote_preview.parent.mkdir(parents=True)
    remote_preview.write_bytes(b"rebuildable-preview")
    embedding = EmbeddingIndexStore(settings.embedding_index_root)
    embedding.initialize()
    workflow_profile = settings.workflow_profiles_root / "anima-mansui" / "profile.json"
    workflow_profile.parent.mkdir(parents=True)
    workflow_profile.write_text('{"profile_id":"anima-mansui"}', encoding="utf-8")
    project = CreativeStore(settings.database_path)
    project.initialize()
    project.create_project({"title": "备份验收项目", "brief_zh": "黄昏图书馆"})
    expected_roots = {
        "test-results/prompt-hub/result.json": "result",
        "datasets/workspaces/dataset-test/workspace.json": "workspace",
        "datasets/project-sources/project-test/.prompt-hub-lineage.json": "lineage",
        "exports/datasets/version-test/manifest.json": "export",
        "lora-projects/lora-test/project.json": "lora",
    }
    for relative_path, content in expected_roots.items():
        path = settings.library_root / relative_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
    return expected_roots


def test_backup_verify_and_restore_to_new_directory(settings, tmp_path) -> None:
    expected_roots = _seed_backup_roots(settings)

    backup_path = tmp_path / "backups" / "snapshot-1"
    created = BackupManager(settings).create(backup_path)
    assert created["ok"] is True
    manifest = created["manifest"]
    assert manifest["format"] == "soda-prompt-hub-backup-v1"
    assert "sources/git (可从 Git 重建, 只记录 revision)" in manifest["excluded_roots"]
    assert (backup_path / "payload" / "private" / "notes" / "soda.txt").is_file()
    assert (backup_path / "payload" / "remote-nodes" / "nodes.json").is_file()
    assert (backup_path / "payload" / "remote-nodes" / "lora-catalog" / "catalog.json").is_file()
    assert not (backup_path / "payload" / "remote-nodes" / "lora-previews").exists()
    assert (
        backup_path / "payload" / "workflow-profiles" / "anima-mansui" / "profile.json"
    ).is_file()
    for relative_path in expected_roots:
        assert (backup_path / "payload" / relative_path).is_file()

    verified = verify_backup(backup_path)
    assert verified["ok"] is True
    assert all(item["integrity"] == "ok" for item in verified["sqlite"])

    restored = tmp_path / "restored-library"
    outcome = BackupManager(settings).restore_to_new_directory(backup_path, restored)
    assert outcome["ok"] is True
    assert (restored / "private" / "notes" / "soda.txt").read_text() == "personal note"
    assert (restored / "remote-nodes" / "nodes.json").is_file()
    assert (restored / "database" / "prompt-library.sqlite").is_file()
    assert (restored / "indexes" / "embeddings" / "embeddings.sqlite").is_file()
    assert (restored / "workflow-profiles" / "anima-mansui" / "profile.json").is_file()
    for relative_path, content in expected_roots.items():
        assert (restored / relative_path).read_text(encoding="utf-8") == content
    restored_projects = CreativeStore(restored / "database" / "prompt-library.sqlite")
    assert restored_projects.list_projects()[0]["title"] == "备份验收项目"


def test_restore_reopens_studio_draft_wordlists_and_source_mapping(settings, tmp_path):
    projects = CreativeStore(settings.database_path)
    projects.initialize()
    studio = StudioStore(settings, projects, GalleryStore(settings))
    draft_id = studio.generation_draft("comfyui")["project_id"]
    studio.save_project(draft_id, {"studio": {"body": "morning fog"}})
    studio.save_wordlist("weather/fog", "mist\nhaze")
    external = tmp_path / "external"
    external.mkdir()
    (external / "external-only.txt").write_text("leave at source", encoding="utf-8")
    save_local_source_mapping(settings, "sd-wildcards", external)

    manager = BackupManager(settings)
    backup = tmp_path / "snapshot"
    manager.create(backup)
    restored = tmp_path / "restored"
    manager.restore_to_new_directory(backup, restored)
    config = Settings(
        restored, restored / "database/prompt-library.sqlite", restored / "sources/git"
    )
    restored_studio = StudioStore(config, CreativeStore(config.database_path), GalleryStore(config))
    draft = restored_studio.generation_draft("comfyui")
    assert (draft["project_id"], draft["studio"]["body"]) == (draft_id, "morning fog")
    assert restored_studio.wordlists() == [
        {"name": "weather/fog", "content": "mist\nhaze", "count": 2}
    ]
    assert mapped_source_path(config, "sd-wildcards", config.git_sources_root) == external
    assert not list(restored.rglob("external-only.txt"))


def test_backup_rejects_tampering_and_nonempty_restore_target(settings, tmp_path) -> None:
    PromptDatabase(settings.database_path).initialize()
    backup_path = tmp_path / "backups" / "snapshot-2"
    BackupManager(settings).create(backup_path)
    manifest = json.loads((backup_path / "manifest.json").read_text(encoding="utf-8"))
    first = Path(manifest["files"][0]["path"])
    (backup_path / "payload" / first).write_bytes(b"tampered")
    assert verify_backup(backup_path)["ok"] is False
    with pytest.raises(MaintenanceError, match="校验失败"):
        BackupManager(settings).restore_to_new_directory(
            backup_path,
            tmp_path / "restored",
        )

    clean_backup = tmp_path / "backups" / "snapshot-3"
    BackupManager(settings).create(clean_backup)
    nonempty = tmp_path / "nonempty"
    nonempty.mkdir()
    (nonempty / "keep.txt").write_text("keep", encoding="utf-8")
    with pytest.raises(MaintenanceError, match="为空"):
        BackupManager(settings).restore_to_new_directory(clean_backup, nonempty)


def test_backup_rejects_low_disk_without_leaving_partial_directory(
    settings,
    tmp_path,
    monkeypatch,
) -> None:
    PromptDatabase(settings.database_path).initialize()
    destination = tmp_path / "backups" / "no-space"
    monkeypatch.setattr(
        "prompt_hub.maintenance.shutil.disk_usage",
        lambda _path: SimpleNamespace(free=0),
    )

    with pytest.raises(MaintenanceError, match="磁盘剩余空间不足"):
        BackupManager(settings).create(destination)

    assert not destination.exists()
    assert not list(destination.parent.glob(f".{destination.name}.tmp-*"))


def test_doctor_checks_selected_tagger_model(settings, monkeypatch) -> None:
    model_root = settings.wd14_model_root
    model_root.mkdir(parents=True)
    (model_root / "model.onnx").write_bytes(b"fake")
    monkeypatch.setattr(
        "prompt_hub.maintenance.shutil.disk_usage",
        lambda _path: SimpleNamespace(free=10 * 1024**3),
    )
    monkeypatch.setattr("prompt_hub.maintenance._service_check", lambda _url: {"ok": True})

    report = doctor(settings)

    wd14_check = next(item for item in report["checks"] if item["name"] == "wd14_model")
    assert wd14_check["ok"] is True
    assert wd14_check["detail"] == f"{settings.wd14_model_name}: {model_root}"


def test_backup_api_runs_verified_background_job_and_is_visible_in_webui(
    settings,
    tmp_path,
) -> None:
    _seed_backup_roots(settings)
    destination = tmp_path / "api-backup"
    with TestClient(create_app(settings)) as client:
        status = client.get("/api/maintenance/backup-status").json()
        assert status["estimated_bytes"] > 0
        assert status["default_parent"]
        created = client.post(
            "/api/maintenance/backups",
            json={"destination": str(destination)},
        )
        assert created.status_code == 202
        job_id = created.json()["job_id"]
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            job = client.get(f"/api/jobs/{job_id}").json()
            if job["status"] in {"completed", "failed", "canceled"}:
                break
            time.sleep(0.02)
        assert job["status"] == "completed", job
        assert job["result"]["ok"] is True
        assert job["result"]["backup_path"] == str(destination)
        assert verify_backup(destination)["ok"] is True
        page = client.get("/").text
        assert "完整备份与自动校验" in page
        assert "/api/maintenance/backups" in page
