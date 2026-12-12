from __future__ import annotations

import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient

from prompt_hub.agent_prompt_studio import STUDIO_ID, STUDIO_PRESET, studio_context
from prompt_hub.agent_workbench import AgentWorkbench
from prompt_hub.api import create_app
from prompt_hub.creative import CreativeStore
from prompt_hub.gallery import GalleryStore
from prompt_hub.model_connections import ModelConnectionStore
from prompt_hub.studio_store import StudioError, StudioStore, write_json

ENTRY = "---\nname: image-prompt-studio\n---\n主入口"
CARDS = {
    "SKILL.md": ENTRY,
    "references/visual-light-color.md": "光色参考",
    "references/anime-camera-framing.md": "镜头参考",
    "references/reverse.md": "反推参考",
}


@pytest.fixture
def agent(settings):
    store = StudioStore(settings, CreativeStore(settings.database_path), GalleryStore(settings))
    return AgentWorkbench(settings.library_root, ModelConnectionStore(settings), store)


def bundle(variant, *, entry=ENTRY):
    plugin = "repo/plugins/image-prompt-studio/" if variant == "repo" else "image-prompt-studio/"
    root = plugin + "skills/image-prompt-studio/" if variant == "repo" else plugin
    raw = io.BytesIO()
    with zipfile.ZipFile(raw, "w") as archive:
        if variant == "sfw":
            archive.writestr(root + "references/model-rules.md", "模型精简规则")
        else:
            archive.writestr(plugin + "rulepacks/anima-v4/anima-prompt/SKILL.md", "专项正文")
            archive.writestr(plugin + "scripts/import_rulepacks.py", "raise RuntimeError")
            archive.writestr(root + "references/catalog.md", "../../../rulepacks/anima-v4")
        for name, text in {**CARDS, "SKILL.md": entry}.items():
            archive.writestr(root + name, text)
    return raw.getvalue()


@pytest.mark.parametrize("variant", ["sfw", "full"])
def test_zip_upgrade_preserves_chat_selection_and_isolates_rulepacks(agent, variant):
    initial = agent.install(bundle(variant), f"image-prompt-studio-skill-{variant}.zip")
    updated = agent.install(bundle(variant, entry=ENTRY + " v2"), "local.zip")
    assert updated["id"] == initial["id"]
    assert len(agent.packages()) == 1
    assert updated["prompt_studio"] == variant
    assert updated["instructions"] == ENTRY + " v2"
    assert not updated["tool_files"]
    tools, _ = agent.tool_catalog([updated])
    assert [tool["function"]["name"] for tool in tools] == ["image_request", "package_read_file"]
    context = studio_context([updated], text="来点氛围感", has_images=False)
    assert "光色参考" in context
    assert "镜头参考" in context
    assert "反推参考" not in context
    assert "专项正文" not in context
    assert "N1" in context
    assert "低步数" in context
    targeted = studio_context(
        [updated], text="请只调整提示词里的画幅和机位，其余细节保持原状", has_images=False
    )
    assert "镜头参考" in targeted
    assert "光色参考" not in targeted
    if variant == "full":
        assert updated["files"]["references/catalog.md"] == "../rulepacks/anima-v4"
        path = "rulepacks/anima-v4/anima-prompt/SKILL.md"
        result = agent.package_tool(
            [updated], "package_read_file", {"path": path, "package_id": updated["id"]}, []
        )
        assert result["text"] == "专项正文"
    else:
        assert "references/model-rules.md" in context


def test_existing_studio_import_is_adapted_without_mutating_saved_file(agent):
    previous = agent.install(ENTRY.encode(), "SKILL.md")
    assert previous["prompt_studio"] == "skill"
    assert "参考卡不完整" in studio_context([previous], text="菜单", has_images=False)
    previous.pop("prompt_studio")
    previous.update(files=agent.archive_files(bundle("full")), instructions=ENTRY + "专项正文")
    path = agent.root / "packages" / (previous["id"] + ".json")
    write_json(path, previous)
    restored = agent.packages()[0]
    assert restored["id"] == previous["id"]
    assert restored["instructions"] == ENTRY
    assert json.loads(path.read_text(encoding="utf-8")) == previous
    sfw = agent.install(bundle("sfw"), "sfw.zip")
    with pytest.raises(StudioError, match="一個"):
        studio_context([restored, sfw], text="", has_images=True)


def test_catalog_download_is_pinned_validated_and_kept_separate(settings, monkeypatch):
    urls = []
    responses = iter([bundle("sfw"), bundle("repo")])

    def download(request, **_kwargs):
        urls.append(request.full_url)
        return io.BytesIO(next(responses))

    monkeypatch.setattr("prompt_hub.agent_workbench.urlopen", download)
    with TestClient(create_app(settings)) as client:
        path = "/api/agent/packages/catalog/" + STUDIO_ID
        assert client.post(path).status_code == 422
        assert not client.get("/api/agent/bootstrap").json()["packages"]
        local = client.post("/api/agent/packages?filename=full.zip", content=bundle("full")).json()
        package = client.post(path).json()
        assert package["id"] != local["id"]
        assert package["revision"] == STUDIO_PRESET["revision"]
        assert client.post(path).json()["id"] == package["id"]
        assert len(urls) == 2
        assert urls[-1].endswith("/zipball/" + STUDIO_PRESET["revision"])
        bootstrap = client.get("/api/agent/bootstrap").json()
        assert {"id": STUDIO_ID, **STUDIO_PRESET} in bootstrap["catalog"]
        assert len(bootstrap["packages"]) == 2
        official = next(item for item in bootstrap["packages"] if item["catalog_id"] == STUDIO_ID)
        assert official["prompt_studio"] == "full"
        assert "files" not in official


def test_image_only_chat_receives_guidance_and_followup_keeps_choices(agent, tmp_path, monkeypatch):
    endpoint = agent.models.save_endpoint(
        {"label": "test", "provider": "openai_compatible", "base_url": "https://example.test/v1"}
    )
    agent.models.save_endpoint_models(
        endpoint["id"], [{"name": "test", "enabled": True, "supports_vision": True}]
    )
    picture = tmp_path / "reference.png"
    picture.write_bytes(b"stub")
    monkeypatch.setattr(agent.studio.gallery, "resolve_asset_path", lambda _asset: picture)
    requests = []
    suggestions = "### 画面提案\n1. 前景逆光\n2. 低机位冷光\n3. 暖色俯视"

    def reply(request, **_kwargs):
        requests.append(json.loads(request.data)["messages"])
        choices = [{"message": {"content": suggestions}}]
        return io.BytesIO(json.dumps({"choices": choices}).encode())

    monkeypatch.setattr("prompt_hub.agent_workbench.urlopen", reply)
    chat = agent.create()["id"]
    options = {"model": agent.models.list_model_options()[0]["id"]}
    with pytest.raises(StudioError, match="訊息"):
        agent.chat(chat, {**options, "assets": ["image"]})
    package = agent.install(bundle("full"), "full.zip")
    options["packages"] = [package["id"]]
    agent.chat(chat, {**options, "assets": ["image"]})
    agent.chat(chat, {**options, "text": "2, NAI5"})
    system = requests[0][0]["content"]
    for field in ("主题与风格", "正文", "负面词", "后缀与署名", "Base Prompt", "Character 1", "UC"):
        assert field in system
    assert "反推参考" in system
    assert "专项正文" not in system
    assert "零脑力" in requests[0][-1]["content"][0]["text"]
    assert "### 画面提案" in system
    assert "每项只用一行" in system
    assert requests[1][-2]["content"] == suggestions
    assert requests[1][-1]["content"] == "2, NAI5"


@pytest.mark.parametrize("engine", ["comfyui", "novelai"])
def test_review_is_read_only_before_confirming_first_draft(settings, engine):
    path = f"/api/workbench/drafts/{engine}"
    mapping = settings.library_root / "studio" / "generation-drafts.json"
    projects = CreativeStore(settings.database_path)
    with TestClient(create_app(settings)) as client:
        before = projects.list_projects()
        preview = client.get(path)
        assert preview.status_code == 200
        assert projects.list_projects() == before
        assert not mapping.exists()
        created = client.post(path, json={}).json()
        assert created["studio"] == preview.json()["studio"]
        assert mapping.is_file()
        original = mapping.read_bytes()
        assert client.get(path).json() == {"studio": created["studio"]}
        assert mapping.read_bytes() == original
