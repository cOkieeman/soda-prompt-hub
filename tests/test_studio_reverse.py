import io
import json
import re
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from prompt_hub import studio_reverse as rev
from prompt_hub.api import create_app
from prompt_hub.model_connections import ModelConnectionStore
from prompt_hub.web import INDEX_HTML


def test_reverse_api(settings, monkeypatch):
    monkeypatch.setenv("SODA_EVA02_ROOT", str(settings.library_root / "missing"))
    with TestClient(create_app(settings)) as client:
        pid = client.post("/api/studio/projects", json={"title": "reverse"}).json()["project_id"]
        root = f"/api/studio/projects/{pid}"
        buf = io.BytesIO()
        Image.new("RGB", (128, 128), "orange").save(buf, "PNG")
        item = client.post(
            root + "/images?kind=reference&reverse_only=true", content=buf.getvalue()
        ).json()["item_id"]
        before = client.get(root).json()["images"]
        assert before[0]["review"] == "excluded"
        q = {"item": item, "mode": "local", "sections": ["clothing", "style"]}

        def call(**extra):
            return client.post(root + "/reverse", json={**q, **extra})

        assert set(call().json()["failed"]) == {"eva", "style"}
        assert not rev.local_endpoint("https://remote.example/v1")
        assert call(local="six").status_code == 422
        assert call(character=1.2).status_code == 422
        assert call(sections=["unknown"]).status_code == 422
        monkeypatch.setattr(
            rev,
            "local_tags",
            lambda *_: {
                "general": {"red_dress": 0.9, "watercolor": 0.85},
                "character": {"test": 0.99},
            },
        )
        assert call().json()["fields"]["style"]["tags"] == []
        assert call(mode="joint").json()["sources"] == ["eva"]

        monkeypatch.setattr(
            ModelConnectionStore,
            "resolve",
            lambda *_: SimpleNamespace(base_url="http://127.0.0.1:24917/v1"),
        )
        seen = []

        def vision(**kw):
            seen.append(kw)
            if "candidates" not in kw["text_prompt"]:
                return json.dumps(
                    dict(
                        zip(
                            rev.STYLE_AXES,
                            [["dry marks", "fine grain"], "fine lines", "glazes", "gloss"],
                            strict=True,
                        )
                    )
                )
            return json.dumps(
                {
                    "tags": ["ink"],
                    "long": "Ink.",
                    "fields": {"clothing": {"tags": ["ink"], "long": "Ink."}},
                }
            )

        monkeypatch.setattr(rev, "_external_vision_completion", vision)
        result = call(mode="joint", model="mock").json()
        assert result["sources"] == ["eva", "mock"]
        assert result["tags"] == ["ink"]
        assert result["long"] == "Ink."
        assert seen[0]["image_data_url"].startswith("data:image/jpeg")
        assert "watercolor" not in seen[0]["text_prompt"]
        assert "watercolor" in seen[1]["text_prompt"]
        assert json.loads(seen[1]["text_prompt"])["requested"] == ["clothing"]
        assert result["fields"]["style"]["parts"]["linework"] == "fine lines"
        only = call(mode="joint", model="mock", sections=["style"]).json()
        assert only["fields"]["style"]["parts"]["brushwork"] == "dry marks, fine grain"
        assert only["raw"] == {}
        assert only["sources"] == ["mock"]
        assert len(seen) == 3
        assert call(mode="vision", model="mock").json()["raw"] == {}
        assert client.get(root).json()["images"] == before


def test_canvas_browser():  # noqa: PLR0915 - one continuous interaction
    playwright = pytest.importorskip("playwright.sync_api")
    with playwright.sync_playwright() as runtime:
        browser = runtime.chromium.launch(channel="msedge")
        page = browser.new_page()
        page.set_default_timeout(3000)
        errors = []
        page.on("pageerror", lambda error: errors.append(error.stack))
        html = re.sub(r"<script\b.*?</script>", "", INDEX_HTML, flags=re.DOTALL | re.IGNORECASE)
        page.route(
            "**/*",
            lambda route: (
                route.fulfill(content_type="text/html", body=html)
                if route.request.is_navigation_request()
                else route.abort()
            ),
        )
        page.goto("http://localhost/")
        page.evaluate("""() => {
          window.project={project_id:"a",studio:{body:"",prefix:"",suffix:"",negative:"",reference_modes:{},locks:{}}};
          window.edits=[]; window.SodaPromptEditor={markup:()=>""};
          window.SodaStudio={current:()=>({project,
            bootstrap:{connections:{providers:[]},reverse_models:[{id:"q",label:"Q"}]},
            images:["a","b"].map(item_id=>({item_id,title:item_id,kind:"reference",review:"excluded"}))}),
            setFields:f=>edits.push(f)};
          window.fetch=async (url,opts)=>{
            const q=JSON.parse(opts.body);
            if(window.delay) await new Promise(resolve=>window.release=resolve);
            return {ok:true,json:async()=>({sources:["eva"],failed:[],raw:{},tags:[],long:"",
              fields:Object.fromEntries(q.sections.map(k=>[k,{tags:[q.item+k],long:"Long "+k,
                parts:k==="style"?{brushwork:q.item+k}:undefined}]))})};
          };
        }""")
        page.evaluate(
            """() => document.body.insertAdjacentHTML("beforeend",
            '<div id="workbenchGenerationHost"><div class="workbench-canvas"></div></div>')"""
        )
        for script in ["novelai.js", "creation_canvas.js"]:
            page.add_script_tag(
                content=(Path(rev.__file__).parent / "web_assets" / script).read_text(
                    encoding="utf8"
                )
            )
        page.evaluate("""() => {
          window.dispatchEvent(new Event("soda-studio-images"));
          creationReverse.open=true;
          studioBody.value="original";
        }""")
        assert not errors, errors

        def click(selector):
            page.eval_on_selector(selector, "e=>e.click()")

        def select(selector, value):
            page.select_option(selector, value, force=True)

        def result():
            return page.input_value("#creationReverseResult")

        assert page.input_value("#creationReverseModel") == "q"
        assert page.input_value("#rvMode") == "joint"
        assert page.text_content("#rvLocal") == "WD-EVA02-2026"
        page.evaluate("""() => {
          localStorage.setItem("soda.reverse.v1", JSON.stringify({
            values:["local","six",true,"0.52",false,"0.95",false,"0.5","60","balanced_f1","Anima"],
            keys:["person","style"]
          }));
        }""")
        click("#rvRestore")
        assert page.input_value("#rvGeneral") == "0.52"
        assert page.input_value("#rvFormat") == "Anima"
        click("#rvAll")
        select("#creationReverseImage", "a")
        select("#rvFields section:nth-child(5) select", "b")
        click("#creationReverseRun")
        assert "bstyle" in result()
        assert "aperson" in result()
        click("#rvAppend")
        assert page.evaluate("edits[0].body").startswith("original\n")
        page.evaluate("document.querySelector('[data-lock=body]').checked=true")
        click("#creationReverseApply")
        assert page.evaluate("edits.length") == 1
        click("#rvFill")
        assert page.evaluate("edits[1].prefix") == "bstyle"
        assert page.evaluate("!('body' in edits[1])")
        page.evaluate("rvReplace.value='replacement';rvReplace.dispatchEvent(new Event('input'))")
        assert "replacement" in result()
        assert "aperson" not in result()
        click("#rvFields section:nth-child(3) button:last-child")
        assert "bstyle" in result()
        click("#rvOnly")
        assert result() == "bstyle"
        click("#rvTechnique input")
        assert result() == ""
        click("#rvTechnique input")
        assert result() == "bstyle"
        click("#rvStar")
        click("#rvSave")
        click("#rvAll")
        click("#rvRestore")
        assert result() == "bstyle"
        click("#rvFields section:nth-child(5) label:nth-child(2) input")
        select("#rvFormat", "MOSS")
        assert result() == "bstyle."
        click("#rvAll")
        assert "Long action" in result()
        page.evaluate("window.delay=true")
        click("#creationReverseRun")
        select("#creationReverseImage", "b")
        page.evaluate("release()")
        assert result() == "bstyle."
        page.evaluate(
            "window.project={...project,project_id:'other'}; "
            "dispatchEvent(new Event('soda-studio-images'))"
        )
        assert result() == ""
        assert not errors, errors
        browser.close()


def test_probability_contract(monkeypatch, tmp_path):

    for name in ("model.onnx", "selected_tags.csv"):
        (tmp_path / name).touch()
    image = tmp_path / "x.png"
    Image.new("RGB", (8, 8), "blue").save(image)
    values = np.array([[0.9, 0.1]], dtype=np.float32)

    def run(_outputs, inputs):
        assert inputs["input"].shape == (1, 3, 448, 448)
        assert inputs["input"][0, 2, 0, 0] > 1
        return [values]

    fake = SimpleNamespace(
        labels=[("a", 0), ("b", 4)],
        session=SimpleNamespace(run=run),
        input_meta=SimpleNamespace(name="input"),
        output_meta=SimpleNamespace(name="output"),
    )
    monkeypatch.setattr(rev, "load", lambda *_args, **_kwargs: fake)
    probs, _ = rev.scores(image, tmp_path)
    assert probs[0] == pytest.approx(0.9)
    values[0, 0] = 2
    with pytest.raises(rev.StudioError):
        rev.scores(image, tmp_path)


def test_flat_local_vision_response(monkeypatch, tmp_path):
    models = SimpleNamespace(
        resolve=lambda _: SimpleNamespace(base_url="http://127.0.0.1:24917/v1")
    )
    q = rev.Reverse(item="test", mode="vision", sections=["style", "light"])
    flat = {
        "style": {"tags": ["ink"], "long": "Ink."},
        "light": {"tags": ["sunlight"], "long": "Soft light."},
    }

    def completion(**kwargs):
        template = json.loads(kwargs["text_prompt"])["template"]
        assert list(template["fields"]) == q.sections
        return json.dumps(flat)

    monkeypatch.setattr(rev, "_external_vision_completion", completion)
    monkeypatch.setattr(rev, "_image_data_url", lambda _: "data:image/jpeg;base64,")
    result = rev.review(models, tmp_path, q, {})
    assert result["fields"] == flat
    assert result["tags"] == ["ink", "sunlight"]
    assert result["long"] == "Ink. Soft light."


def test_style_only_never_calls_tagger(monkeypatch, tmp_path):
    store = SimpleNamespace(image_path=lambda *_: tmp_path)
    models = SimpleNamespace(resolve=lambda _: SimpleNamespace(base_url="http://localhost:8080"))
    monkeypatch.setattr(rev, "local_tags", lambda *_: pytest.fail("style must skip EVA"))
    monkeypatch.setattr(rev, "_image_data_url", lambda _: "image")
    monkeypatch.setattr(
        rev, "_external_vision_completion", lambda **_: '{"linework":["thin","thin"]}'
    )
    q = rev.Reverse(item="photo", model="local", sections=["style"])
    assert q.mode == "joint"
    result = rev.analyze(store, models, "project", q)
    assert result["fields"]["style"]["parts"]["materials"] == ""
    assert result["tags"] == ["thin"]
    assert result["failed"] == []
