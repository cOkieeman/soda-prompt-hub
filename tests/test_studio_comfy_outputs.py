from __future__ import annotations

import hashlib
from io import BytesIO
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from prompt_hub.api import create_app
from prompt_hub.background_jobs import BackgroundJobRunner, BackgroundJobStore
from prompt_hub.gallery import GalleryError
from prompt_hub.studio_outputs import collect_comfy_images
from prompt_hub.studio_store import StudioError
from prompt_hub.studio_workflows import final_output_node
from prompt_hub.windows_worker_core import WorkerError


@pytest.fixture
def client(settings, monkeypatch):
    monkeypatch.setattr(BackgroundJobRunner, "start", lambda _self: None)
    with TestClient(create_app(settings)) as test_client:
        yield test_client


def png(color, *, compression=6, changed_pixel=False):
    image = BytesIO()
    pixels = Image.new("RGB", (12, 8), color)
    if changed_pixel:
        pixels.putpixel((11, 7), (0, 0, 127))
    pixels.save(image, "PNG", compress_level=compression)
    return image.getvalue()


def descriptor(filename, kind="output", folder="Krea2"):
    return {"filename": filename, "subfolder": folder, "type": kind}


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
    outputs = {
        "p1": {"images": [descriptor("ignore.png", "temp")]},
        "p2": {"images": [selected, descriptor("input.png", "input")]},
        "s": {
            "images": [
                descriptor("bad.png", folder=".."),
                descriptor("absent.png"),
                descriptor("saved.png"),
            ]
        },
    }
    service, payload, context, downloads = mock_execution(
        client, monkeypatch, outputs, {"temp.png": data}, selected="p2"
    )
    service.providers.save({"comfy_output_root": str(root)})
    job = service.generation_job(payload, context)
    assert downloads == [selected]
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
    service, payload, context, downloads = mock_execution(
        client,
        monkeypatch,
        {"s": {"images": [selected]}},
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
    for endpoint in (
        "http://example.test/comfy",
        "https://example.test/other",
        "https://example.test:444/comfy",
        "https://foo.example.test/comfy",
    ):
        assert service.providers.mapped_output_root(endpoint) is None
    for values in (
        {"comfy_output_url": "not a URL"},
        {"comfy_output_root": "missing-relative"},
        {"comfy_output_root": str(root / "missing")},
    ):
        assert client.put(settings, json=values).status_code == 422
    assert client.put(settings, json={"comfy_output_root": ""}).status_code == 200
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
