"""Exercise the assembled pages, including nodes reparented by the column layouts."""

import json
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from prompt_hub.api import create_app
from prompt_hub.background_jobs import BackgroundJobRunner, BackgroundJobStore
from prompt_hub.web import render_index_html


@pytest.fixture
def hub(settings, monkeypatch):
    playwright = pytest.importorskip("playwright.sync_api")
    monkeypatch.setattr(BackgroundJobRunner, "start", lambda _self: None)
    html = render_index_html("QA", usage_mode="windows_local")
    calls, errors = [], []
    mocks = {"/api/models": {"models": []}, "/api/online-gallery/account": {"username": ""}}
    with TestClient(create_app(settings)) as client, playwright.sync_playwright() as runtime:
        if Path(runtime.chromium.executable_path).is_file():
            browser = runtime.chromium.launch()
        else:
            try:
                browser = runtime.chromium.launch(channel="msedge")
            except playwright.Error:
                pytest.skip("No local Chromium or Edge")
        page = browser.new_page(viewport={"width": 1520, "height": 940}, reduced_motion="reduce")
        page.set_default_timeout(5000)
        page.add_init_script('localStorage.setItem("soda-creation-guide-v1", "done")')
        page.on("pageerror", errors.append)

        def intercept(route):
            request = route.request
            url = urlsplit(request.url)
            if url.netloc != "localhost":
                return route.abort()
            if url.path == "/":
                return route.fulfill(body=html, content_type="text/html; charset=utf-8")
            if url.path in mocks:
                return route.fulfill(json=mocks[url.path])
            if not url.path.startswith("/api/") or url.path.startswith("/api/online-gallery/"):
                return route.fulfill(status=204)
            calls.append((request.method, url.path))
            response = client.request(
                request.method,
                url.path + ("?" + url.query if url.query else ""),
                content=request.post_data_buffer,
                headers={"Content-Type": request.headers.get("content-type", "application/json")},
            )
            return route.fulfill(
                status=response.status_code,
                body=response.content,
                content_type=response.headers.get("content-type", "application/json"),
            )

        page.route("**/*", intercept)
        yield page, client, calls, mocks
        browser.close()
        assert not errors


def test_reparented_job_buttons_cancel_and_retry_exactly_once(hub, settings):
    page, client, calls, _ = hub
    project = client.app.state.studio.store.create_project("Review", "anima")
    jobs = BackgroundJobStore(settings.database_path)
    job = jobs.enqueue("studio_caption", {"project_id": project["project_id"]})
    page.goto("http://localhost/?view=datasets&tab=jobs&project=" + project["project_id"])
    page.click("#studioJobs [data-job-cancel]")
    page.locator("#studioJobs [data-job-retry]").wait_for()
    assert jobs.get(job["job_id"])["status"] == "canceled"
    page.click("#studioJobs [data-job-retry]")
    page.locator("#studioJobs [data-job-cancel]").wait_for()
    assert jobs.get(job["job_id"])["status"] == "queued"
    for operation in ("cancel", "retry"):
        assert calls.count(("POST", f"/api/studio/jobs/{job['job_id']}/{operation}")) == 1


def test_upload_partial_failure_and_tagger_batch_use_the_open_project(hub, settings):
    page, client, _, _ = hub
    store = client.app.state.studio.store
    project = store.create_project("Test", "anima")["project_id"]
    other = store.create_project("Other", "anima")["project_id"]
    page.goto("http://localhost/?view=tagger&project=" + project)
    page.wait_for_function("id => SodaStudio.current().project?.project_id === id", arg=project)
    image = BytesIO()
    Image.new("RGB", (64, 64), "blue").save(image, format="PNG")
    page.locator("#studioCandidateFiles").set_input_files(
        [
            {"name": "good.png", "mimeType": "image/png", "buffer": image.getvalue()},
            {"name": "bad.png", "mimeType": "image/png", "buffer": b"invalid"},
        ]
    )
    page.wait_for_function("SodaStudio.current().images.length === 1")
    assert page.locator("#sodaActivityDock").get_attribute("data-state") == "failed"
    page.evaluate("() => { window.ensureCaptionModels = async () => true; }")
    page.select_option("#studioCaptionMethod", "wd14", force=True)
    assert page.locator("#studioCaptionModelField").is_hidden()
    page.click("#studioCaptionBatch")
    page.wait_for_function("SodaStudio.current().jobs.length === 1")
    jobs = BackgroundJobStore(settings.database_path).list_jobs(project_id=project)
    assert jobs[0]["payload"]["method"] == "wd14"
    assert jobs[0]["payload"]["item_ids"] == [store.images(project, "candidate")[0]["item_id"]]
    page.evaluate(
        """id => window.setPromptHubView('datasets',
        {route:{view:'datasets', project:id, step:'caption'}})""",
        other,
    )
    page.wait_for_function("id => SodaStudio.current().project?.project_id === id", arg=other)
    assert page.locator("#studioCaptionMethod").input_value() == "vision"


def test_gallery_soda_opens_clicked_original_once_and_online_sends_visible_prompt(hub):
    page, _, _, mocks = hub
    mocks["/api/sources/soda-wildcards/facets"] = {"lines": [], "categories": [], "labels": {}}
    visuals = [{"original_url": f"/original{i}", "thumbnail_url": f"/thumb{i}"} for i in (1, 2)]
    mocks["/api/search"] = {
        "total": 1,
        "results": [{"title": "Pair", "metadata": {}, "visuals": visuals, "content": "test"}],
    }
    page.goto("http://localhost/?view=gallery&tab=soda-wildcards")
    page.locator(".soda-gallery-previews a").last.click()
    assert page.locator("dialog[open] img").get_attribute("src").endswith("/original2")
    assert len(page.context.pages) == 1
    page.keyboard.press("Escape")
    entry = {"source": "aitag", "id": "301", "title": "Set", "favorite": False}
    mocks["/api/online-gallery/search"] = {"items": [entry], "has_more": False}
    mocks["/api/online-gallery/detail/aitag/301"] = {
        **entry,
        "original_url": "https://example.invalid/one.jpg",
        "prompt": "summary",
        "metadata": {},
        "media": [
            {"url": "https://example.invalid/one.jpg", "prompt": "first"},
            {"url": "https://example.invalid/two.jpg", "prompt": "second"},
        ],
    }
    page.click("[data-gallery-tab=online]")
    page.evaluate(
        "() => { SodaWorkbench.applySlots = async slots => { window.sent = slots.body; }; }"
    )
    for prompt in ("first", "second"):
        page.locator("#onlineGrid [data-online-open]").first.click()
        page.locator("#onlineSendPrompt").wait_for()
        if prompt == "second":
            page.click("#onlineMediaNext")
        assert page.locator("#onlinePrompt").text_content() == prompt
        page.click("#onlineSendPrompt")
        assert page.evaluate("window.sent") == prompt


def test_novelai_clear_and_undo_are_scoped_to_the_current_tab(hub):
    page, *_ = hub
    page.goto("http://localhost/?view=creative&engine=novelai")
    page.locator("#creationClear").wait_for()
    page.evaluate("""SodaStudio.setFields({body:"before",suffix:"old",prefix:"old",
        prefix_rows:[{text:"row",enabled:true}],locked_values:{body:"locked"}})""")
    page.click("#creationClear")
    assert page.evaluate("SodaStudio.current().project.studio.locked_values") == {}
    page.evaluate('SodaStudio.setFields({suffix:"edited"})')
    page.click("#creationUndoClear")
    assert page.evaluate("""() => { const r = SodaStudio.current().project.studio;
        return [r.body, r.suffix, r.locked_values.body]; }""") == ["before", "edited", "locked"]
    page.click("[data-canvas-tab=fixed]")
    page.click("#creationClear")
    assert not page.evaluate("SodaStudio.current().project.studio.prefix_rows")
    page.click("#creationUndoClear")
    assert page.evaluate("SodaStudio.current().project.studio.prefix_rows[0].text") == "row"


def test_oc_import_reaches_canvas_without_repurposing_latest_draft(hub):
    page, client, *_ = hub
    page.goto("http://localhost/?view=creative&engine=comfyui")
    page.wait_for_function("SodaStudio.current().project?.studio.backend === 'comfyui'")
    project = page.evaluate("SodaStudio.current().project.project_id")
    draft_url = "/api/studio/projects/" + project
    title = client.get(draft_url).json()["project"]["title"]
    data = {
        "version": 4,
        "format": "oc-manager-full-database",
        "characters": [
            {
                "id": "qa",
                "name": "Luna",
                "age": 24,
                "appearance": {"face": {"front": "silver hair"}},
            }
        ],
    }
    page.goto("http://localhost/?view=characters")
    page.locator("#ocFile").set_input_files(
        {"name": "sample.json", "mimeType": "application/json", "buffer": json.dumps(data).encode()}
    )
    page.evaluate("ocFile.closest('details').open = true")
    page.click("#ocImportButton")
    page.locator(".oc-preview").last.click()
    page.click("[data-start-oc]")
    page.click("#applyOcSeed")
    page.wait_for_function("SodaStudio.current().project?.studio.body.includes('silver hair')")
    assert client.get(draft_url).json()["project"]["title"] == title
    assert any(item.get("character_id") for item in client.get("/api/creative/projects").json())


def test_library_tracks_keep_single_body_multiple_styles_and_separate_character(hub):
    page, _, _, mocks = hub
    mocks["/api/nai-recipes/use"] = {}
    page.goto("http://localhost/?view=prompts")
    page.wait_for_function("document.body.dataset.appView === 'prompts'")
    page.evaluate("""() => SodaPromptLibrary.render([...['a','b','c','d','e','f'].map((id,k)=>({
        source_id:'qa',external_id:id,title:id,content:id,
        kind:['prompt','style','style','prompt','style','character_reference'][k],
        model_family:k>=4?'novelai':'anima',metadata:{},visuals:[]
    })), {source_id:'nai-korean',external_id:'g',title:'Style',content:'fallback',
        kind:'style',model_family:'novelai',visuals:[],
        metadata:{artist_string:'ink',character_artist_strings:[{slot:2,artist_string:'line'}]}
    }])""")
    for index in range(7):
        page.click(f'[data-library-index="{index}"]')
    preview = page.locator("#libraryCombined").input_value()
    assert "line" in preview
    assert "fallback" not in preview
    page.click("[data-assembly-track=comfyui]")
    page.click("#libraryApply")
    page.wait_for_function("SodaStudio.current().project?.studio.body === 'd'")
    assert page.evaluate("SodaStudio.current().project.studio.prefix") == "b\n\nc"
    page.wait_for_function("!document.querySelector('#workbenchCreation').dataset.loading")
    page.goto("http://localhost/?view=prompts")
    page.click("[data-assembly-track=novelai]")
    page.click("#libraryApply")
    page.wait_for_function("SodaStudio.current().project?.studio.characters?.[0]?.prompt === 'f'")
    assert page.evaluate("SodaStudio.current().project.studio.body") == "e,\nink"
    assert page.evaluate("SodaStudio.current().project.studio.characters[1].prompt") == "line"


def test_catalog_mounts_on_comfy_and_saves_only_enabled_triggers(hub):
    page, client, _, mocks = hub
    item = {
        "lora_id": "test",
        "name": "Test",
        "relative_path": "Anima/test.safetensors",
        "model_family": "anima",
        "trigger_words": ["first", "second"],
        "tags": [],
    }
    mocks["/api/windows-loras/status"] = {"available": True}
    mocks["/api/windows-loras"] = {"total": 1, "results": [item]}
    page.goto("http://localhost/?view=lora")
    page.evaluate("""() => Object.defineProperty(navigator,'clipboard',{
        value:{writeText: async text => { window.copied = text; }}
    }) && true""")
    page.click("[data-lora-copy-trigger]")
    assert page.evaluate("window.copied") == "first, second"
    page.click("[data-lora-add-workbench]")
    page.wait_for_function("SodaStudio.current().project?.studio.loras?.length === 1")
    page.evaluate("creationComfy.open = true")
    page.click('[data-studio-lora-trigger="0"][data-trigger-index="1"]')
    page.evaluate("SodaStudio.save()")
    project = page.evaluate("SodaStudio.current().project.project_id")
    recipe = client.get("/api/studio/projects/" + project).json()["project"]["studio"]
    assert recipe["backend"] == "comfyui"
    assert recipe["loras"][0]["active_triggers"] == ["first"]


def test_local_device_page_initializes_and_refreshes_without_legacy_guide(hub):
    page, _, calls, _ = hub
    page.goto("http://localhost/?view=remote&tab=tasks")
    page.locator("#remoteNodeGrid [data-remote-node]").first.wait_for()
    page.wait_for_function(
        """() => document.querySelector("#remoteTaskSummary").textContent.includes("历史记录")"""
    )
    assert page.locator("#remotePage").get_attribute("data-usage-mode") == "windows_local"
    assert "本机 Windows" in page.locator("#remoteNodeGrid").inner_text()
    assert ("GET", "/api/remote-nodes") in calls
    page.locator("#remoteTaskRefresh").click()
    assert "读取失败" not in page.locator("#remoteTaskSummary").inner_text()
