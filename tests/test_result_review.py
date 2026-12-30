from __future__ import annotations

import json
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from prompt_hub.api import create_app
from prompt_hub.creative import apply_result_review
from prompt_hub.local_model import (
    LocalModelError,
    analyze_result_image,
    caption_mode_contract,
    draft_anima_tags,
    draft_krea2_caption,
)
from prompt_hub.result_media import resolve_result_image


def _image_bytes() -> bytes:
    output = BytesIO()
    Image.new("RGB", (96, 128), "navy").save(output, "PNG")
    return output.getvalue()


def _project() -> dict[str, object]:
    return {
        "title": "结果图复盘",
        "brief_zh": "银发调查员在图书馆读信",
        "safety_mode": "adult",
        "target_profile": "anima",
        "slots": {"character": "adult investigator", "scene": "old library"},
        "slot_locks": {"character": True},
        "references": [{"source_id": "clio", "title": "Gothic Ink", "slot": "style"}],
        "generation": {"steps": 28, "seed": 123, "result_images": ["old-result.png"]},
        "test_notes": "原始记录",
    }


def _analysis() -> dict[str, object]:
    return {
        "model": "vision-model",
        "summary_zh": "画面主体清楚,服装细节不足。",
        "observed_slots": {
            "character": "silver-haired adult investigator",
            "outfit": "dark military coat",
            "scene": "bright studio",
        },
        "strengths": ["主体清晰"],
        "issues": ["手部不稳定"],
        "improvements": ["加强手部动作描述"],
        "reconstructed_prompts": {
            "anima_positive": "1girl, silver hair",
            "anima_negative": "bad hands",
            "krea2_positive": "An adult investigator reading a letter.",
            "krea2_avoid": "Avoid malformed hands.",
        },
        "safety_warning": "",
    }


def test_apply_result_review_respects_locks_and_existing_slots() -> None:
    result = apply_result_review(_project(), _analysis(), fill_empty_slots=True)
    assert result["slots"]["character"] == "adult investigator"
    assert result["slots"]["outfit"] == "dark military coat"
    assert result["slots"]["scene"] == "old library"
    assert "原始记录" in result["test_notes"]
    assert "手部不稳定" in result["test_notes"]


def test_result_upload_media_analyze_and_apply(settings, monkeypatch) -> None:
    captured = {}

    def fake_analyze_result_image(**kwargs):
        captured.update(kwargs)
        return _analysis()

    monkeypatch.setattr(
        "prompt_hub.creative_routes.analyze_result_image", fake_analyze_result_image
    )
    with TestClient(create_app(settings)) as client:
        project = client.post("/api/creative/projects", json=_project()).json()
        project_id = project["project_id"]
        upload = client.post(
            f"/api/creative/projects/{project_id}/results",
            params={"filename": "sample.png"},
            content=_image_bytes(),
            headers={"Content-Type": "image/png"},
        )
        assert upload.status_code == 201
        asset = upload.json()["asset"]
        assert asset["width"] == 96
        assert client.get(asset["thumbnail_url"]).headers["content-type"] == "image/webp"
        assert client.get(asset["original_url"]).headers["content-type"] == "image/png"

        analyzed = client.post(
            f"/api/creative/projects/{project_id}/results/{asset['asset_id']}/analyze",
            json={"model": "vision-model"},
        )
        assert analyzed.status_code == 200
        assert captured["image_path"].is_file()
        assert analyzed.json()["issues"] == ["手部不稳定"]

        branched = client.post(
            f"/api/creative/projects/{project_id}/results/{asset['asset_id']}/branch",
            json={"analysis": analyzed.json()},
        )
        assert branched.status_code == 201
        next_project = branched.json()
        assert next_project["title"] == "结果图复盘 · V2"
        assert next_project["lineage"]["iteration"] == 2
        assert next_project["lineage"]["parent_project_id"] == project_id
        assert next_project["lineage"]["source_asset_id"] == asset["asset_id"]
        assert next_project["lineage"]["review"]["observed_slots"]["outfit"] == (
            "dark military coat"
        )
        assert next_project["generation"]["steps"] == 28
        assert next_project["generation"]["seed"] == 123
        assert next_project["generation"]["result_images"] == []
        assert "result_assets" not in next_project["generation"]
        assert next_project["slots"] == project["slots"]
        assert next_project["slot_locks"] == project["slot_locks"]
        assert next_project["references"] == project["references"]
        assert "加强手部动作描述" in next_project["test_notes"]
        exported_branch = client.get(
            f"/api/creative/projects/{next_project['project_id']}/export"
        ).json()
        assert exported_branch["project"]["lineage"]["iteration"] == 2
        assert client.get(asset["original_url"]).status_code == 200

        applied = client.post(
            f"/api/creative/projects/{project_id}/results/{asset['asset_id']}/apply",
            json={"analysis": analyzed.json(), "fill_empty_slots": True},
        )
        assert applied.status_code == 200
        updated = applied.json()
        assert updated["slots"]["character"] == "adult investigator"
        assert updated["slots"]["outfit"] == "dark military coat"
        assert updated["slots"]["scene"] == "old library"
        assert "手部不稳定" in updated["test_notes"]
        assert (
            client.post(
                f"/api/creative/projects/{project_id}/results/missing/branch",
                json={"analysis": analyzed.json()},
            ).status_code
            == 404
        )
        assert (
            client.post(
                "/api/creative/projects/missing/results/missing/branch",
                json={"analysis": analyzed.json()},
            ).status_code
            == 404
        )


def test_iteration_context_and_apply_api(settings) -> None:
    with TestClient(create_app(settings)) as client:
        parent = client.post("/api/creative/projects", json=_project()).json()
        child_values = {
            **_project(),
            "title": "结果图复盘 · V2",
            "slots": {"character": "adult investigator", "scene": "old library"},
            "lineage": {
                "iteration": 2,
                "parent_iteration": 1,
                "parent_project_id": parent["project_id"],
                "review": _analysis(),
            },
        }
        child = client.post("/api/creative/projects", json=child_values).json()
        url = f"/api/creative/projects/{child['project_id']}/iteration"
        context = client.get(url)
        assert context.status_code == 200
        assert context.json()["parent_available"] is True
        assert context.json()["applicable_slots"] == ["outfit"]

        applied = client.post(url + "/apply")
        assert applied.status_code == 200
        assert applied.json()["applied_slots"] == ["outfit"]
        assert applied.json()["project"]["slots"]["outfit"] == "dark military coat"
        assert applied.json()["project"]["slots"]["character"] == "adult investigator"
        assert client.post(url + "/apply").json()["applied_slots"] == []
        assert client.get("/api/creative/projects/missing/iteration").status_code == 404
        assert client.post("/api/creative/projects/missing/iteration/apply").status_code == 404


def test_result_upload_rejects_invalid_media_and_paths(settings) -> None:
    with TestClient(create_app(settings)) as client:
        project = client.post("/api/creative/projects", json=_project()).json()
        project_id = project["project_id"]
        response = client.post(
            f"/api/creative/projects/{project_id}/results",
            params={"filename": "fake.png"},
            content=b"not-an-image",
        )
        assert response.status_code == 422
        assert client.get(f"/result-media/{project_id}/original/missing").status_code == 404
    assert (
        resolve_result_image(
            settings,
            project_id="../outside",
            variant="original",
            stored_name="image.png",
        )
        is None
    )


def test_local_vision_analysis_normalizes_response(tmp_path, monkeypatch) -> None:
    image_path = tmp_path / "result.png"
    Image.new("RGB", (64, 64), "white").save(image_path)
    captured = {}

    def fake_request(_url, **kwargs):
        captured.update(kwargs)
        return {
            "output": [{"type": "message", "content": json.dumps(_analysis(), ensure_ascii=False)}]
        }

    monkeypatch.setattr("prompt_hub.local_model._request_json", fake_request)
    result = analyze_result_image(
        image_path=image_path,
        project=_project(),
        model="vision-model",
    )
    image_url = captured["payload"]["input"][0]["data_url"]
    assert image_url.startswith("data:image/jpeg;base64,")
    assert captured["payload"]["input"][1]["type"] == "text"
    assert captured["payload"]["reasoning"] == "off"
    assert captured["payload"]["store"] is False
    assert result["observed_slots"]["outfit"] == "dark military coat"
    assert result["reconstructed_prompts"]["anima_negative"] == "bad hands"


def test_local_vision_krea2_caption_uses_native_chat_and_english(tmp_path, monkeypatch) -> None:
    image_path = tmp_path / "dataset.png"
    Image.new("RGB", (80, 120), "teal").save(image_path)
    captured = {}

    def fake_request(_url, **kwargs):
        captured.update(kwargs)
        return {
            "output": [
                {
                    "type": "message",
                    "content": json.dumps(
                        {
                            "caption": "An adult character stands in soft teal studio light.",
                            "observations": {"lighting": "soft teal studio light"},
                            "safety_warning": "",
                        }
                    ),
                }
            ]
        }

    monkeypatch.setattr("prompt_hub.local_model._request_json", fake_request)
    result = draft_krea2_caption(
        image_path=image_path,
        model="vision-model",
        existing_caption="A previous reviewed caption.",
    )
    assert captured["payload"]["reasoning"] == "off"
    assert captured["payload"]["input"][0]["type"] == "image"
    assert "previous reviewed caption" in captured["payload"]["input"][1]["content"]
    assert result["draft"] == "An adult character stands in soft teal studio light."
    assert result["observations"]["lighting"] == "soft teal studio light"


def test_krea2_caption_settings_replace_subject_without_forcing_photo(
    tmp_path,
    monkeypatch,
) -> None:
    image_path = tmp_path / "dataset.png"
    Image.new("RGB", (80, 120), "teal").save(image_path)
    captured = {}

    def fake_request(_url, **kwargs):
        captured.update(kwargs)
        return {
            "output": [
                {
                    "type": "message",
                    "content": json.dumps(
                        {
                            "caption": "A woman sits on a chair in a white dress.",
                            "observations": {"subject": "woman", "outfit": "white dress"},
                            "safety_warning": "",
                        }
                    ),
                }
            ]
        }

    monkeypatch.setattr("prompt_hub.local_model._request_json", fake_request)
    result = draft_krea2_caption(
        image_path=image_path,
        model="vision-model",
        mode="portrait",
        trigger="miru",
        options={"avoid_meta_phrases": True, "lighting": True},
        max_tokens=123,
    )

    assert captured["payload"]["max_output_tokens"] == 123
    assert "portrait" in captured["payload"]["system_prompt"]
    assert "facial features" in captured["payload"]["system_prompt"]
    assert "avoid meta phrases" in captured["payload"]["system_prompt"]
    assert result["draft"].startswith("miru sits on a chair")
    assert "photo" not in result["draft"]
    assert "realistic" not in result["draft"]


@pytest.mark.parametrize(
    ("caption", "expected"),
    [
        (
            "A young woman sitting on a chair in a white dress.",
            "miru sitting on a chair in a white dress.",
        ),
        (
            "A close-up of a woman sitting on a chair.",
            "A close-up of miru sitting on a chair.",
        ),
    ],
)
def test_krea2_subject_replacement_handles_common_openings(
    tmp_path,
    monkeypatch,
    caption,
    expected,
) -> None:
    image_path = tmp_path / "dataset.png"
    Image.new("RGB", (80, 120), "teal").save(image_path)

    def fake_request(_url, **_kwargs):
        return {
            "output": [
                {
                    "type": "message",
                    "content": json.dumps(
                        {
                            "caption": caption,
                            "observations": {},
                            "safety_warning": "",
                        }
                    ),
                }
            ]
        }

    monkeypatch.setattr("prompt_hub.local_model._request_json", fake_request)
    result = draft_krea2_caption(
        image_path=image_path,
        model="vision-model",
        mode="portrait",
        trigger="miru",
    )

    assert result["draft"] == expected


def test_local_vision_anima_tags_parse_json_tags(tmp_path, monkeypatch) -> None:
    image_path = tmp_path / "dataset.png"
    Image.new("RGB", (80, 120), "teal").save(image_path)
    captured = {}

    def fake_request(_url, **kwargs):
        captured.update(kwargs)
        return {
            "output": [
                {
                    "type": "message",
                    "content": json.dumps(
                        {
                            "tags": ["1girl", "solo", "blue_eyes"],
                            "rating": "safe",
                            "safety_warning": "",
                        }
                    ),
                }
            ]
        }

    monkeypatch.setattr("prompt_hub.local_model._request_json", fake_request)
    result = draft_anima_tags(
        image_path=image_path,
        model="vision-model",
        existing_tags="solo",
    )
    assert captured["payload"]["reasoning"] == "off"
    assert captured["payload"]["input"][0]["type"] == "image"
    assert "Existing reviewed or draft Anima tags" in captured["payload"]["input"][1]["content"]
    assert result["tagger"] == "model"
    assert result["model"] == "vision-model"
    assert result["tag_string"] == "1girl, solo, blue_eyes"
    assert result["general"][0] == {"tag": "1girl"}
    assert "score" not in result["general"][0]
    assert result["rating"] == {"tag": "safe"}
    assert "score" not in result["rating"]


def test_anima_caption_settings_prefix_trigger_preserve_structure_and_ignore_sentence_options(
    tmp_path,
    monkeypatch,
) -> None:
    image_path = tmp_path / "dataset.png"
    Image.new("RGB", (80, 120), "teal").save(image_path)
    captured = {}

    def fake_request(_url, **kwargs):
        captured.update(kwargs)
        return {
            "output": [
                {
                    "type": "message",
                    "content": json.dumps(
                        {
                            "tags": ["1girl", "solo", "blue_eyes", "white_dress"],
                            "rating": "safe",
                            "safety_warning": "",
                        }
                    ),
                }
            ]
        }

    monkeypatch.setattr("prompt_hub.local_model._request_json", fake_request)
    result = draft_anima_tags(
        image_path=image_path,
        model="vision-model",
        mode="portrait",
        trigger="miru",
        options={"avoid_meta_phrases": True, "avoid_vague": True, "plain_words": True},
    )

    assert "avoid meta phrases" not in captured["payload"]["system_prompt"]
    assert result["tag_string"].startswith("miru, 1girl, solo")
    assert "blue_eyes" not in result["tag_string"]
    assert "photo" not in result["tag_string"]
    assert "realistic" not in result["tag_string"]


def test_anima_mode_filtering_uses_exact_tag_groups_not_substrings(tmp_path, monkeypatch) -> None:
    image_path = tmp_path / "dataset.png"
    Image.new("RGB", (80, 120), "teal").save(image_path)

    def fake_request(_url, **_kwargs):
        return {
            "output": [
                {
                    "type": "message",
                    "content": json.dumps(
                        {
                            "tags": [
                                "1girl",
                                "solo",
                                "two-tone_hair",
                                "multicolored_hair",
                                "surface",
                                "face",
                            ],
                            "rating": "safe",
                            "safety_warning": "",
                        }
                    ),
                }
            ]
        }

    monkeypatch.setattr("prompt_hub.local_model._request_json", fake_request)
    style = draft_anima_tags(
        image_path=image_path,
        model="vision-model",
        mode="style",
        trigger="miru",
    )
    portrait = draft_anima_tags(
        image_path=image_path,
        model="vision-model",
        mode="portrait",
        trigger="miru",
    )

    style_tags = style["tag_string"].split(", ")
    portrait_tags = portrait["tag_string"].split(", ")
    assert "two-tone_hair" in style_tags
    assert "multicolored_hair" in style_tags
    assert "surface" in portrait_tags
    assert "face" not in portrait_tags


def test_caption_mode_contract_matches_documented_modes_and_options() -> None:
    contract = caption_mode_contract()
    assert [mode["id"] for mode in contract["modes"]] == [
        "general",
        "portrait",
        "outfit",
        "style",
    ]
    portrait = next(mode for mode in contract["modes"] if mode["id"] == "portrait")
    assert portrait == {
        "id": "portrait",
        "label": "肖像",
        "omits": "面部五官",
        "trigger_label": "人物称呼",
    }
    options = {option["id"]: option for option in contract["options"]}
    assert set(options) == {
        "age",
        "lighting",
        "light_source",
        "camera_angle",
        "action",
        "content_rating",
        "exclude_artwork_info",
        "avoid_meta_phrases",
        "depth_of_field",
        "shot_type",
        "avoid_vague",
        "plain_words",
    }
    assert options["avoid_meta_phrases"]["profiles"] == ["krea2"]
    assert all(option["default"] is False for option in contract["options"])


def test_local_vision_anima_tags_rejects_non_json(tmp_path, monkeypatch) -> None:
    image_path = tmp_path / "dataset.png"
    Image.new("RGB", (80, 120), "teal").save(image_path)

    def fake_request(_url, **_kwargs):
        return {"output": [{"type": "message", "content": "1girl, solo"}]}

    monkeypatch.setattr("prompt_hub.local_model._request_json", fake_request)
    with pytest.raises(LocalModelError, match="Anima 标签草稿 JSON"):
        draft_anima_tags(image_path=image_path, model="vision-model")


def test_local_vision_anima_tags_reports_missing_external_model(tmp_path) -> None:
    image_path = tmp_path / "dataset.png"
    Image.new("RGB", (80, 120), "teal").save(image_path)
    with pytest.raises(LocalModelError, match="外部模型连接不存在或已删除"):
        draft_anima_tags(image_path=image_path, model="external-1111111111111111::vision-model")
