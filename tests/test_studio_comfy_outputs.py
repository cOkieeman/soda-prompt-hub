from __future__ import annotations

import hashlib
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from io import BytesIO
from threading import Event
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from prompt_hub.api import create_app
from prompt_hub.background_jobs import BackgroundJobRunner, BackgroundJobStore
from prompt_hub.gallery import GalleryError, GalleryStore
from prompt_hub.studio_outputs import collect_comfy_images
from prompt_hub.studio_store import StudioError, normalize_recipe
from prompt_hub.studio_workflows import compile_graph, final_output_node
from prompt_hub.windows_worker_core import WorkerError


@pytest.fixture
def client(settings, monkeypatch):
    monkeypatch.setattr(BackgroundJobRunner, "start", lambda _self: None)
    with TestClient(create_app(settings)) as test_client:
        yield test_client


@pytest.mark.parametrize("title", ["positive", "body"])
def test_loras_reach_preview_and_submitted_graph(client, monkeypatch, title):
    original = {
        "1": {"class_type": "CLIPTextEncode", "_meta": {"title": title}, "inputs": {"text": ""}},
        "2": {
            "class_type": "Lora Loader (LoraManager)",
            "inputs": {"loras": {"__value__": [{"name": "First", "active": False}]}},
        },
        "3": {"class_type": "SaveImage", "inputs": {"images": ["1", 0]}},
    }
    base = (
        "/api/studio/projects/"
        + client.post("/api/studio/projects", json={"title": "LoRA QA"}).json()["project_id"]
    )
    imported = client.post("/api/studio/workflows?target=anima", json=original).json()
    loras = [
        {
            "relative_path": "sub/first.safetensors",
            "trigger_words": ["first", "unused"],
            "active_triggers": ["first"],
            "strength": 0.25,
            "clip_strength": 0.5,
        },
        {"name": "off", "enabled": False, "trigger_words": ["disabled"]},
        {"name": "silent", "trigger_words": ["ignored"], "active_triggers": []},
        {"name": "next", "trigger_words": ["FIRST", "second"]},
        *[{"name": f"model-{i}"} for i in range(65)],
    ]
    recipe = {
        "body": "body",
        "prefix": "prefix",
        "suffix": "suffix",
        "text_mode": "manual",
        "workflow_id": imported["profile_id"],
        "loras": loras,
    }
    saved = client.put(base, json={"studio": recipe}).json()
    assert saved["studio"]["loras"][2]["active_triggers"] == []
    preview = client.post(base + "/preview", json={"count": 1}).json()
    expected = "prefix\n\nfirst, second\n\nbody\n\nsuffix"
    assert preview["rows"][0]["positive"] == expected
    response = client.post(base + "/generate", json={"preview_id": preview["preview_id"]})
    assert response.status_code == 202, response.text
    job_id = response.json()["job_ids"][0]
    payload = client.get("/api/jobs/" + job_id).json()["payload"]
    submitted = []

    def queue(graph, **_):
        submitted.append(graph)
        msg = "stop before GPU"
        raise WorkerError(msg)

    monkeypatch.setattr(
        "prompt_hub.studio_service.ComfyUIClient",
        lambda *_, **__: SimpleNamespace(queue_prompt=queue),
    )
    with pytest.raises(WorkerError, match="stop before GPU"):
        client.app.state.studio.generation_job(
            payload, SimpleNamespace(job_id=job_id, update=lambda *_: None)
        )
    assert submitted[0]["1"]["inputs"]["text"] == expected
    entries = submitted[0]["2"]["inputs"]["loras"]["__value__"]
    assert len(entries) == 68
    assert [item["name"] for item in entries[:3]] == ["First", "silent", "next"]
    assert entries[0]["active"]
    assert entries[0]["strength"] == 0.25
    assert entries[0]["clipStrength"] == 0.5
    assert not original["2"]["inputs"]["loras"]["__value__"][0]["active"]


def test_lora_wildcard_v2_preserves_impact_body_and_rejects_ambiguous_names():
    graph = {
        "1": {"class_type": "CLIPTextEncode", "inputs": {"text": ""}},
        "2": {"class_type": "KSampler", "inputs": {"positive": ["1", 0]}},
        "3": {"class_type": "Lora Loader (LoraManager)", "inputs": {"loras": {"__value__": []}}},
    }
    recipe = normalize_recipe(
        {
            "wildcard_v2": {"enabled": True},
            "loras": [
                {"relative_path": "a/file.safetensors", "trigger_words": ["word"], "strength": 0}
            ],
        }
    )
    row = {"prefix": "", "body": "draw", "suffix": "", "positive": "word, draw"}
    result = compile_graph(graph, recipe, row)
    assert result["1"]["inputs"]["text"] == "word, draw"
    assert result["3"]["inputs"]["loras"]["__value__"][0]["strength"] == 0
    recipe["loras"].append({"relative_path": "b/FILE.safetensors"})
    with pytest.raises(StudioError, match="同名 LoRA"):
        compile_graph(graph, recipe, row)


def test_missing_lora_loader_rejected_only_for_active_loras():
    row = {"body": "body", "prefix": "", "suffix": "", "positive": "body"}
    recipe = {"loras": [{"name": "model", "enabled": False}]}
    assert compile_graph({}, recipe, row) == {}
    recipe["loras"][0]["enabled"] = True
    with pytest.raises(StudioError, match="LoraManager"):
        compile_graph({}, recipe, row)


def png(color, *, compression=6, changed_pixel=False):
    image = BytesIO()
    pixels = Image.new("RGB", (12, 8), color)
    if changed_pixel:
        pixels.putpixel((11, 7), (0, 0, 127))
    pixels.save(image, "PNG", compress_level=compression)
    return image.getvalue()


def descriptor(filename, kind="output", folder="Krea2"):
    return {"filename": filename, "subfolder": folder, "type": kind}


@contextmanager
def pause_scan(settings, root_id, method, monkeypatch):
    worker = GalleryStore(settings)
    reached, proceed = Event(), Event()
    original = getattr(worker, method)

    def wait_at_file(*args, **kwargs):
        reached.set()
        assert proceed.wait(10)
        return original(*args, **kwargs)

    monkeypatch.setattr(worker, method, wait_at_file)
    with ThreadPoolExecutor(max_workers=1) as pool:
        result = pool.submit(worker.scan_root, root_id)
        try:
            assert reached.wait(10)
            yield
        finally:
            proceed.set()
        assert result.result(timeout=10)["failed"] == []


@pytest.mark.parametrize("initial", ["new", "online", "missing"])
def test_scan_keeps_simultaneous_studio_receipts_readable(
    client, tmp_path, settings, monkeypatch, initial
):
    root = tmp_path / "output"
    folder = root / "Krea2"
    folder.mkdir(parents=True)
    seed = folder / "seed.png"
    seed.write_bytes(png("red"))
    result = folder / "result.png"
    raw = png("blue")
    service, payload, context, _downloads = mock_execution(
        client, monkeypatch, {"s": {"images": [descriptor(result.name)]}}, {result.name: raw}
    )
    gallery = service.store.gallery
    rid = gallery.register_root({"path": str(root)})["root_id"]
    service.providers.save({"comfy_output_root": str(root)})
    prior_asset = None
    if initial != "new":
        result.write_bytes(raw)
        prior_asset = gallery.import_mapped_output(raw, root=root, relatives=["Krea2/result.png"])
        result.unlink()
        if initial == "missing":
            gallery.scan_root(rid)
            assert gallery.require_asset(prior_asset["asset_id"])["availability"] == "offline"
    # The walk has enumerated this folder with just seed.png in it.
    with pause_scan(settings, rid, "_scan_image", monkeypatch):
        result.write_bytes(raw)
        item_id = service.generation_job(payload, context)["item_ids"][0]
    asset_id = service.store.image(payload["project_id"], item_id)["asset_id"]
    if prior_asset:
        assert asset_id == prior_asset["asset_id"]
    url = f"/api/gallery/assets/{asset_id}"
    assert client.get(url).json()["availability"] == "online"
    assert client.get(url + "/media/original").content == raw
    assert service.store.image_path(payload["project_id"], item_id) == result
    assert not list(gallery.original_root.iterdir())
    result.unlink()
    gallery.scan_root(rid)
    assert client.get(url).json()["availability"] == "offline"
    assert client.get(url + "/media/original").status_code == 404
    assert client.get(url + "/media/thumbnail").status_code == 200


@pytest.mark.parametrize("replaced", [True, False])
def test_older_scan_cannot_reassign_origin_updated_by_newer_scan(
    client, tmp_path, settings, monkeypatch, replaced
):
    root = tmp_path / "output"
    root.mkdir()
    path = root / "overwritten.png"
    path.write_bytes(png("red"))
    gallery = client.app.state.studio.store.gallery
    rid = gallery.register_root({"path": str(root)})["root_id"]
    gallery.scan_root(rid)
    original_id = gallery.list_assets()["items"][0]["asset_id"]
    # The older worker has inspected the old file but has not refreshed its origin.
    with pause_scan(settings, rid, "_record_origin", monkeypatch):
        if replaced:
            raw = png("blue", compression=0)
            path.write_bytes(raw)
            assert gallery.scan_root(rid)["imported"] == 1
        else:
            path.unlink()
            assert gallery.scan_root(rid)["scanned"] == 0
    assert client.get(f"/api/gallery/assets/{original_id}/media/original").status_code == 404
    if not replaced:
        assert gallery.require_asset(original_id)["origins"][0]["missing"]
        return
    ids = {asset["asset_id"] for asset in gallery.list_assets()["items"]}
    (newer_id,) = ids - {original_id}
    assert client.get(f"/api/gallery/assets/{newer_id}/media/original").content == raw
    path.unlink()
    gallery.scan_root(rid)
    assert client.get(f"/api/gallery/assets/{newer_id}/media/original").status_code == 404


def mock_execution(client, monkeypatch, outputs, files, *, selected="", endpoint=None):  # noqa: PLR0913
    service = client.app.state.studio
    project = service.store.create_project("Comfy output", "krea2")
    recipe = {**project["studio"], "comfy_output_node": selected}
    if endpoint:
        recipe["comfy_url"] = endpoint
    payload = {"project_id": project["project_id"], "recipe": recipe, "prompt": {}}
    downloads = []

    def download(image):
        downloads.append(image)
        return files[image["filename"]]

    def history(identifier):
        assert identifier == "accepted-prompt"
        return {"status": {"completed": True}, "outputs": outputs}

    fake = SimpleNamespace(history=history, download_output=download, system_stats=dict)
    monkeypatch.setattr("prompt_hub.studio_service.ComfyUIClient", lambda *_, **__: fake)
    context = SimpleNamespace(job_id="job-output", update=lambda *_: None)
    service.store.save_execution(
        context.job_id, project["project_id"], payload, "accepted-prompt", "accepted"
    )
    return service, payload, context, downloads


def test_mapped_save_outputs_reference_existing_files_across_retry(client, tmp_path, monkeypatch):
    root = tmp_path / "output"
    folder = root / "Krea2"
    folder.mkdir(parents=True)
    first, second = descriptor("first.png"), descriptor("second.png")
    files = {"first.png": png("red"), "second.png": png("blue")}
    first_path = folder / "first.png"
    first_path.write_bytes(files["first.png"])
    original_time = first_path.stat().st_mtime_ns
    outputs = {
        "preview": {"images": [descriptor("unused.png", "temp")]},
        "save": {"images": [first, second]},
        "source": {"images": [descriptor("reference.png", "input")]},
    }
    service, payload, context, downloads = mock_execution(client, monkeypatch, outputs, files)
    service.providers.save(
        {"comfy_output_root": str(root), "comfy_output_url": "http://localhost:8190/"}
    )
    with pytest.raises(GalleryError, match="找不到已映射"):
        service.generation_job(payload, context)
    assert service.store.execution(context.job_id)["state"] == "accepted"
    second_path = folder / "second.png"
    second_path.write_bytes(files["first.png"])
    with pytest.raises(GalleryError, match="檔案與 ComfyUI 回傳的圖片不同"):
        service.generation_job(payload, context)
    second_path.write_bytes(files["second.png"])
    result = service.generation_job(payload, context)
    assert service.generation_job(payload, context) == result
    assert downloads == [first, second] * 3
    gallery = service.store.gallery
    assert not list(gallery.original_root.iterdir())
    items = service.store.images(payload["project_id"], "candidate")
    assert len(items) == len(result["item_ids"]) == 2
    assert {i["item_id"] for i in items} == set(result["item_ids"])
    for item in items:
        output = item["provenance"]["comfy_output"]
        assert output == {"node_id": "save", **descriptor(output["filename"])}
        assert gallery.resolve_asset_path(item["asset_id"]) == folder / output["filename"]
        assert gallery.resolve_asset_path(item["asset_id"], "thumbnail").is_file()
    assert first_path.stat().st_mtime_ns == original_time
    assert first_path.read_bytes() == files["first.png"]


@pytest.mark.parametrize("variant", ["identical", "recompressed", "one-pixel"])
def test_selected_preview_uses_matching_output_or_manages_temp(
    client, tmp_path, monkeypatch, variant
):
    root = tmp_path / "output"
    folder = root / "Krea2"
    folder.mkdir(parents=True)
    selected = descriptor("temp.png", "temp", "")
    data = png("navy", compression=1)
    permanent = folder / "saved.png"
    stored = (
        data
        if variant == "identical"
        else png("navy", compression=4, changed_pixel=variant == "one-pixel")
    )
    permanent.write_bytes(stored)
    if variant != "identical":
        assert data != stored
    earlier_outputs = (
        [descriptor("bad.png", folder=".."), descriptor("absent.png")]
        if variant != "one-pixel"
        else []
    )
    outputs = {
        "p1": {"images": [descriptor("ignore.png", "temp")]},
        "p2": {"images": [selected, descriptor("input.png", "input")]},
        "s": {"images": [*earlier_outputs, descriptor("saved.png")]},
    }
    service, payload, context, downloads = mock_execution(
        client, monkeypatch, outputs, {"temp.png": data, "saved.png": stored}, selected="p2"
    )
    service.providers.save({"comfy_output_root": str(root)})
    job = service.generation_job(payload, context)
    assert downloads == (
        [selected, descriptor("saved.png")] if variant == "one-pixel" else [selected]
    )
    item = service.store.image(payload["project_id"], job["item_ids"][0])
    assert item["provenance"]["comfy_output"] == {"node_id": "p2", **selected}
    gallery = service.store.gallery
    actual = gallery.resolve_asset_path(item["asset_id"])
    assert gallery.resolve_asset_path(item["asset_id"], "thumbnail").is_file()
    if variant != "one-pixel":
        assert actual == permanent
        assert item["sha256"] == hashlib.sha256(stored).hexdigest()
        assert not list(gallery.original_root.iterdir())
    else:
        assert actual.parent == gallery.original_root
        assert actual.read_bytes() == data


@pytest.mark.parametrize("kind", ["output", "temp"])
def test_unmapped_server_manages_selected_original(client, tmp_path, monkeypatch, kind):
    root = tmp_path / "output"
    root.mkdir()
    selected = descriptor("remote.png", kind)
    data = png("green")
    outputs = {"s": {"images": [selected]}}
    if kind == "temp":
        outputs["other"] = {"images": [descriptor("permanent.png")]}
    service, payload, context, downloads = mock_execution(
        client,
        monkeypatch,
        outputs,
        {"remote.png": data},
        selected="s",
        endpoint="https://example.test/comfy",
    )
    service.providers.save(
        {"comfy_output_root": str(root), "comfy_output_url": "http://localhost:8190/"}
    )
    item_id = service.generation_job(payload, context)["item_ids"][0]
    assert downloads == [selected]
    original = service.store.image_path(payload["project_id"], item_id)
    assert original.parent == service.store.gallery.original_root
    assert original.read_bytes() == data
    assert not list(root.iterdir())


@pytest.mark.parametrize(
    ("endpoint", "kind"),
    [
        ("http://127.0.0.1:8190", "output"),
        ("http://localhost.:8190", "temp"),
        ("http://[::1]:8190", "temp"),
        ("http://127.0.0.2:8190", "output"),
    ],
)
def test_loopback_with_saved_outputs_waits_for_mapping_then_reuses_task(
    client, tmp_path, monkeypatch, endpoint, kind
):
    saved = descriptor("result.png")
    selected = saved if kind == "output" else descriptor("preview.png", "temp", "")
    outputs = {"S": {"images": [saved]}, "P": {"images": [selected]}}
    data = png("purple")
    service, payload, context, downloads = mock_execution(
        client, monkeypatch, outputs, {selected["filename"]: data}, selected="P", endpoint=endpoint
    )
    with pytest.raises(StudioError, match="無法確定本機"):
        service.generation_job(payload, context)
    execution = service.store.execution(context.job_id)
    assert (execution["state"], execution["provider_task_id"]) == ("accepted", "accepted-prompt")
    gallery = service.store.gallery
    assert not list(gallery.original_root.iterdir())
    assert service.store.images(payload["project_id"], "candidate") == []

    root = tmp_path / "output"
    (root / "Krea2").mkdir(parents=True)
    permanent = root / "Krea2" / "result.png"
    permanent.write_bytes(data)
    service.providers.save({"comfy_output_url": endpoint, "comfy_output_root": str(root)})
    item_id = service.generation_job(payload, context)["item_ids"][0]
    assert downloads == [selected, selected]
    assert service.store.image_path(payload["project_id"], item_id) == permanent
    assert not list(gallery.original_root.iterdir())


def test_loopback_preview_only_manages_temp_without_mapping(client, monkeypatch):
    selected = descriptor("preview.png", "temp", "")
    raw = png("red")
    service, payload, context, _ = mock_execution(
        client, monkeypatch, {"p": {"images": [selected]}}, {"preview.png": raw}, selected="p"
    )
    item_id = service.generation_job(payload, context)["item_ids"][0]
    original = service.store.image_path(payload["project_id"], item_id)
    assert original.parent == service.store.gallery.original_root
    assert original.read_bytes() == raw


@pytest.mark.parametrize("endpoint", ["http://127.0.0.1:8190", "https://comfy.example.test"])
def test_selected_preview_retries_offline_mapping_without_creating_original(
    client, tmp_path, monkeypatch, endpoint
):
    root = tmp_path / "output"
    folder = root / "Krea2"
    folder.mkdir(parents=True)
    selected = descriptor("preview.png", "temp", "")
    data = png("blue", compression=1)
    saved = folder / "same.png"
    saved.write_bytes(png("blue", compression=8))
    outputs = {"p": {"images": [selected]}, "s": {"images": [descriptor("same.png")]}}
    service, payload, context, _ = mock_execution(
        client, monkeypatch, outputs, {"preview.png": data}, selected="p", endpoint=endpoint
    )
    service.providers.save({"comfy_output_url": endpoint, "comfy_output_root": str(root)})
    offline = root.rename(tmp_path / "offline")
    with pytest.raises(GalleryError, match="找不到已映射"):
        service.generation_job(payload, context)
    execution = service.store.execution(context.job_id)
    assert (execution["state"], execution["provider_task_id"]) == ("accepted", "accepted-prompt")
    assert not list(service.store.gallery.original_root.iterdir())
    assert service.store.images(payload["project_id"], "candidate") == []
    offline.rename(root)
    item_id = service.generation_job(payload, context)["item_ids"][0]
    assert service.store.image_path(payload["project_id"], item_id) == saved
    assert not list(service.store.gallery.original_root.iterdir())


@pytest.mark.parametrize("unknown", ["missing", "invalid-path", "unsupported-image"])
def test_known_different_and_unverified_output_never_create_a_second_original(
    client, tmp_path, monkeypatch, unknown
):
    root = tmp_path / "output"
    folder = root / "Krea2"
    folder.mkdir(parents=True)
    different = png("red", changed_pixel=True)
    (folder / "different.png").write_bytes(different)
    selected = descriptor("preview.png", "temp", "")
    other = descriptor("other.png", folder=".." if unknown == "invalid-path" else "Krea2")
    if unknown == "unsupported-image":
        Image.new("I;16", (12, 8)).save(folder / "other.png")
    outputs = {"p": {"images": [selected]}, "s": {"images": [other, descriptor("different.png")]}}
    service, payload, context, _ = mock_execution(
        client,
        monkeypatch,
        outputs,
        {"preview.png": png("red"), "different.png": different},
        selected="p",
    )
    service.providers.save({"comfy_output_root": str(root)})
    if unknown == "invalid-path":
        expected = pytest.raises(StudioError, match="檔案路徑有誤")
    else:
        expected = pytest.raises(
            GalleryError, match="無法核實" if unknown == "unsupported-image" else "找不到已映射"
        )
    with expected:
        service.generation_job(payload, context)
    assert not list(service.store.gallery.original_root.iterdir())
    assert service.store.images(payload["project_id"], "candidate") == []
    assert service.store.execution(context.job_id)["state"] == "accepted"


def test_preview_retries_after_mapping_with_wrong_namesake_is_corrected(
    client, tmp_path, monkeypatch
):
    selected = descriptor("preview.png", "temp", "")
    saved = descriptor("saved.png")
    outputs = {"p": {"images": [selected]}, "s": {"images": [saved]}}
    data = png("green")
    wrong = tmp_path / "wrong"
    right = tmp_path / "right"
    for root, raw in [(wrong, png("red")), (right, data)]:
        (root / "Krea2").mkdir(parents=True)
        (root / "Krea2" / "saved.png").write_bytes(raw)
    service, payload, context, downloads = mock_execution(
        client, monkeypatch, outputs, {"preview.png": data, "saved.png": data}, selected="p"
    )
    service.providers.save({"comfy_output_root": str(wrong)})
    with pytest.raises(GalleryError, match="檔案與 ComfyUI 回傳的圖片不同"):
        service.generation_job(payload, context)
    assert not list(service.store.gallery.original_root.iterdir())
    execution = service.store.execution(context.job_id)
    assert (execution["state"], execution["provider_task_id"]) == ("accepted", "accepted-prompt")
    service.providers.save({"comfy_output_root": str(right)})
    item_id = service.generation_job(payload, context)["item_ids"][0]
    assert service.store.image_path(payload["project_id"], item_id) == right / "Krea2" / "saved.png"
    assert downloads == [selected, saved, selected]
    assert not list(service.store.gallery.original_root.iterdir())


@pytest.mark.parametrize("include_saved_in_selection", [True, False])
def test_distinct_previews_verify_each_saved_output_once(
    client, tmp_path, monkeypatch, include_saved_in_selection
):
    first, second = descriptor("p1.png", "temp", ""), descriptor("p2.png", "temp", "")
    saved = descriptor("saved.png")
    files = {"p1.png": png("red"), "p2.png": png("blue"), "saved.png": png("green")}
    outputs = {"p": {"images": [first, second]}}
    if include_saved_in_selection:
        outputs["p"]["images"].append(saved)
    else:
        outputs["s"] = {"images": [saved]}
    root = tmp_path / "output"
    (root / "Krea2").mkdir(parents=True)
    (root / "Krea2" / "saved.png").write_bytes(files["saved.png"])
    service, payload, context, downloads = mock_execution(
        client, monkeypatch, outputs, files, selected="p"
    )
    service.providers.save({"comfy_output_root": str(root)})
    job = service.generation_job(payload, context)
    assert len(job["item_ids"]) == len(outputs["p"]["images"])
    assert downloads == [first, second, saved]
    assert len(list(service.store.gallery.original_root.iterdir())) == 2


@pytest.mark.parametrize(
    ("filename", "folder"),
    [
        ("../x.png", ""),
        ("x.png", "../escape"),
        ("x.png", "D:/escape"),
        (r"C:\x.png", ""),
        ("stream.png:ads", ""),
        ("x.png", "/root"),
    ],
)
def test_mapped_output_rejects_invalid_paths(client, tmp_path, monkeypatch, filename, folder):
    root = tmp_path / "output"
    root.mkdir()
    service, payload, context, _downloads = mock_execution(
        client,
        monkeypatch,
        {"s": {"images": [descriptor(filename, folder=folder)]}},
        {filename: png("red")},
    )
    service.providers.save({"comfy_output_root": str(root)})
    with pytest.raises(StudioError, match="檔案路徑有誤"):
        service.generation_job(payload, context)
    assert service.store.execution(context.job_id)["state"] == "accepted"
    assert not list(service.store.gallery.original_root.iterdir())
    assert service.store.images(payload["project_id"], "candidate") == []


def test_only_selected_image_nodes_are_eligible():
    fake = SimpleNamespace(download_output=lambda d: d["filename"].encode())
    inputs = {"p": {"images": [descriptor("ref.png", "input")]}}
    with pytest.raises(StudioError, match="所選成圖節點沒有返回圖片"):
        collect_comfy_images(fake, inputs, "p")
    assert collect_comfy_images(fake, inputs, None) == []


def test_mapped_endpoint_settings_persist_and_only_match_designated_server(client, tmp_path):
    root = tmp_path / "output"
    root.mkdir()
    settings = "/api/studio/settings"
    assert (
        client.put(
            settings,
            json={"comfy_output_root": str(root), "comfy_output_url": "https://example.test/comfy"},
        ).status_code
        == 200
    )
    config = client.get("/api/studio/bootstrap").json()["connections"]
    assert config["comfy_output_root"] == str(root)
    service = client.app.state.studio
    assert service.providers.mapped_output_root("https://EXAMPLE.test:443/comfy/") == root
    assert service.providers.mapped_output_root("https://user:example@example.test/comfy/") == root
    for endpoint in (
        "http://example.test/comfy",
        "https://example.test/other",
        "https://example.test:444/comfy",
        "https://foo.example.test/comfy",
    ):
        assert service.providers.mapped_output_root(endpoint) is None
    for values in (
        {"comfy_output_url": "not a URL"},
        {"comfy_output_url": "https://user:example@example.test/comfy/"},
        {"comfy_output_root": "missing-relative"},
        {"comfy_output_root": str(root / "missing")},
    ):
        assert client.put(settings, json=values).status_code == 422
    root.rmdir()
    assert client.put(settings, json={"comfy_root": str(tmp_path)}).status_code == 200
    assert service.providers.public()["comfy_output_root"] == str(root)
    assert client.put(settings, json={"comfy_output_root": ""}).status_code == 200
    assert service.providers.public()["comfy_root"] == str(tmp_path)
    assert service.providers.mapped_output_root("https://example.test/comfy") is None


@pytest.mark.parametrize("joined", [True, False])
def test_local_output_is_detected_from_server_args_and_verified(
    client, tmp_path, monkeypatch, joined
):
    root = tmp_path / "output"
    folder = root / "Anima"
    folder.mkdir(parents=True)
    image = descriptor("final.png", folder="Anima")
    data = png("white")
    service, payload, context, _downloads = mock_execution(
        client, monkeypatch, {"s": {"images": [image]}}, {"final.png": data}
    )
    argv = [f"--output-directory={root}"] if joined else ["--output-directory", str(root)]
    fake = SimpleNamespace(
        history=lambda _id: {"outputs": {"s": {"images": [image]}}},
        download_output=lambda _image: data,
        system_stats=lambda: {"system": {"argv": argv}},
    )
    monkeypatch.setattr("prompt_hub.studio_service.ComfyUIClient", lambda *_, **__: fake)
    original = folder / "final.png"
    original.write_bytes(png("black"))
    with pytest.raises(GalleryError, match="檔案與 ComfyUI 回傳的圖片不同"):
        service.generation_job(payload, context)
    original.write_bytes(data)
    item_id = service.generation_job(payload, context)["item_ids"][0]
    assert service.store.image_path(payload["project_id"], item_id) == original
    assert not list(service.store.gallery.original_root.iterdir())


def test_local_discovery_limits_and_manual_mapping_priority(client, tmp_path):
    providers = client.app.state.studio.providers
    local = "http://[::1]:8190"
    remote = "https://remote.example.test"

    def unexpected():
        pytest.fail("Unexpected system_stats call")

    def unavailable():
        msg = "not supported"
        raise WorkerError(msg)

    assert providers.mapped_output_root(remote, unexpected) is None
    assert providers.mapped_output_root(local, unavailable) is None
    with pytest.raises(StudioError, match="無法確定本機") as failure:
        providers.mapped_output_root(
            "http://user:example@[::1]:8190", unavailable, require_local=True
        )
    assert "user" not in str(failure.value)
    assert "example" not in str(failure.value)
    for stats in (
        {},
        {"system": {}},
        {"system": {"argv": ["--output-directory", "relative"]}},
        {"system": {"argv": ["--output-directory"]}},
        {"system": {"argv": "wrong"}},
    ):
        assert providers.mapped_output_root(local, lambda record=stats: record) is None
    root = tmp_path / "mapped"
    root.mkdir()
    providers.save({"comfy_output_root": str(root)})
    assert providers.mapped_output_root(local, unexpected) == root


def test_image_node_selection_bootstrap_queue_and_validation(client, settings):
    base = "/api/studio"
    project = client.post(
        f"{base}/projects", json={"title": "Final output", "target": "krea2"}
    ).json()
    project_url = f"{base}/projects/{project['project_id']}"
    graph = {
        "i": {"class_type": "VAEDecode", "inputs": {}},
        "p": {
            "class_type": "PreviewImage",
            "_meta": {"title": "Final preview"},
            "inputs": {"images": ["i", 0]},
        },
        "q": {"class_type": "PreviewImage", "inputs": {"images": ["i", 0]}},
    }
    profile = client.post(f"{base}/workflows?target=krea2", json=graph).json()
    opts = client.get(f"{base}/bootstrap").json()["workflows"]
    nodes = next(o["image_outputs"] for o in opts if o["profile_id"] == profile["profile_id"])
    assert [(o["node_id"], o["label"]) for o in nodes] == [
        ("p", "Final preview"),
        ("q", "PreviewImage"),
    ]
    recipe = {**project["studio"], "workflow_id": profile["profile_id"], "body": "A forest"}

    def submit(selected):
        saved = client.put(project_url, json={"studio": {**recipe, "comfy_output_node": selected}})
        assert saved.status_code == 200
        preview = client.post(f"{project_url}/preview", json={}).json()
        return client.post(f"{project_url}/generate", json={"preview_id": preview["preview_id"]})

    assert "最終的成圖節點" in submit("").json()["detail"]
    assert "不在目前工作流中" in submit("missing").json()["detail"]
    ok = submit("p")
    assert ok.status_code == 202
    assert client.get(project_url).json()["project"]["studio"]["comfy_output_node"] == "p"
    job = BackgroundJobStore(settings.database_path).get(ok.json()["job_ids"][0])
    assert job["payload"]["comfy_output_node"] == "p"
    del graph["q"]
    assert final_output_node(graph, "") == "p"
    graph["s"] = {"class_type": "SaveImage", "inputs": {"images": ["i", 0]}}
    assert final_output_node(graph, "") == ""
