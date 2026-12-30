from __future__ import annotations

import hashlib
import json

import pytest
from fastapi.testclient import TestClient

from prompt_hub.api import create_app
from prompt_hub.studio_workflows import compile_graph, image_output_nodes, infer_bindings
from prompt_hub.workflow_profiles import (
    MAX_WORKFLOW_BYTES,
    WorkflowProfileError,
    WorkflowProfileStore,
)


def widget(name):
    return {"name": name, "widget": {"name": name}, "link": None}


def saved_canvas():
    return {
        "version": 0.4,
        "nodes": [
            {
                "id": 1,
                "type": "PrimitiveStringMultiline",
                "title": "正文",
                "widgets_values": ["draft"],
            },
            {
                "id": 2,
                "type": "SetNode",
                "inputs": [{"name": "STRING", "link": 1}],
                "widgets_values": ["body"],
            },
            {"id": 3, "type": "GetNode", "widgets_values": ["body"]},
            {
                "id": 4,
                "type": "scope",
                "widgets_values": [1.25],
                "inputs": [widget("scale"), {"name": "text", "link": 2}],
            },
            {
                "id": 5,
                "type": "SaveImage",
                "inputs": [{"name": "images", "link": 3}],
                "widgets_values": ["MOSS/%date:yyyy-MM-dd%/sample"],
            },
            {"id": 6, "type": "Note", "widgets_values": ["disconnected"]},
            {"id": 7, "type": "Muted", "mode": 2},
        ],
        "links": [[1, 1, 0, 2, 0, "STRING"], [2, 3, 0, 4, 1, "STRING"], [3, 4, 0, 5, 0, "IMAGE"]],
        "definitions": {
            "subgraphs": [
                {
                    "id": "scope",
                    "nodes": [
                        {
                            "id": 1,
                            "type": "CustomNode",
                            "inputs": [
                                {"name": "text", "link": 1},
                                {**widget("factor"), "link": 2},
                            ],
                            "widgets_values": [1.0],
                        }
                    ],
                    "links": [
                        {
                            "id": 1,
                            "origin_id": -10,
                            "origin_slot": 1,
                            "target_id": 1,
                            "target_slot": 0,
                        },
                        {
                            "id": 2,
                            "origin_id": -10,
                            "origin_slot": 0,
                            "target_id": 1,
                            "target_slot": 1,
                        },
                        {
                            "id": 3,
                            "origin_id": 1,
                            "origin_slot": 1,
                            "target_id": -20,
                            "target_slot": 0,
                        },
                    ],
                }
            ]
        },
    }


def test_studio_imports_saved_ui_and_reloads_compiled_profile(settings):
    raw = json.dumps(saved_canvas()).encode()
    with TestClient(create_app(settings)) as client:
        url = "/api/studio/workflows?target=moss&filename=drawing.json"
        response = client.post(url, content=raw)
        assert response.status_code == 201
        profile = response.json()
        assert profile["import_format"] == "comfyui_ui"
        assert profile["node_count"] == 3
        assert profile["original_sha256"] == hashlib.sha256(raw).hexdigest()
        assert profile["source_values"]["body"] == "draft"
        saved = client.app.state.studio.workflows.read_graph(profile["profile_id"])
        assert saved["4:1"]["inputs"] == {"text": ["1", 0], "factor": 1.25}
        assert saved["5"]["inputs"] == {"images": ["4:1", 1], "filename_prefix": "MOSS/sample"}
        assert client.post(url, content=raw).json()["profile_id"] == profile["profile_id"]
        assert client.get("/api/studio/bootstrap").json()["workflows"][0]["node_count"] == 3


def test_large_workflow_upload_boundary(settings):
    raw = json.dumps(saved_canvas()).encode().ljust(MAX_WORKFLOW_BYTES)
    with TestClient(create_app(settings)) as client:
        url = "/api/studio/workflows?target=moss"
        assert client.post(url, content=raw).status_code == 201
        rejected = client.post(url, content=raw + b" ")
        assert rejected.status_code == 413
        assert "32 MiB" in rejected.text


def test_large_api_graph_reloads(tmp_path):
    api = {"7": {"class_type": "Custom", "inputs": {"data": "x" * (3 * 1024**2)}}}
    assert import_graph(tmp_path, api) == api


def import_graph(tmp_path, data):
    store = WorkflowProfileStore(tmp_path / "profiles")
    result = store.import_generic(json.dumps(data).encode(), label="x", filename="x.json")
    return store.read_graph(result["profile_id"])


@pytest.mark.parametrize("field", ["api_prompt", "prompt", "workflow"])
def test_wrapped_graph_retains_api_inputs(tmp_path, field):
    api = {"7": {"class_type": "PreviewImage", "inputs": {"images": ["3", 0]}}}
    assert import_graph(tmp_path, {"workflow": saved_canvas(), field: api}) == api


def test_controls_hidden_values_and_bypass(tmp_path):
    graph = import_graph(
        tmp_path,
        {
            "nodes": [
                {
                    "id": 1,
                    "type": "KSampler",
                    "widgets_values": [101, "fixed", 25, 2.5, "euler", "simple", 1],
                },
                {
                    "id": 2,
                    "type": "Bypass",
                    "mode": 4,
                    "inputs": [{"name": "x", "type": "LATENT", "link": 1}],
                    "outputs": [{"type": "LATENT"}],
                },
                {"id": 3, "type": "Reroute", "inputs": [{"name": "x", "link": 2}]},
                {"id": 4, "type": "VAEDecode", "inputs": [{"name": "samples", "link": 3}]},
                {
                    "id": 5,
                    "type": "Lora Loader (LoraManager)",
                    "widgets_values": [
                        {"version": 1, "textWidgetName": "text"},
                        "",
                        [{"name": "a", "active": True}],
                    ],
                },
                {
                    "id": 6,
                    "type": "TriggerWord Toggle (LoraManager)",
                    "widgets_values": [
                        False,
                        True,
                        False,
                        [{"text": "test", "active": True, "highlighted": False}],
                        "test",
                    ],
                },
                {
                    "id": 7,
                    "type": "StringFunction|pysssss",
                    "widgets_values": ["append", "no", "a", "b", "c", "old result"],
                },
            ],
            "links": [[1, 1, 0, 2, 0], [2, 2, 0, 3, 0], [3, 3, 0, 4, 0]],
        },
    )
    assert graph["1"]["inputs"]["steps"] == 25
    assert graph["1"]["inputs"]["scheduler"] == "simple"
    assert graph["4"]["inputs"]["samples"] == ["1", 0]
    assert graph["5"]["inputs"]["loras"]["__value__"][0]["name"] == "a"
    assert graph["6"]["inputs"]["toggle_trigger_words"]["__value__"] == [
        {"text": "test", "active": True}
    ]
    assert graph["7"]["inputs"]["text_c"] == "c"


def test_canvas_preserves_postprocessing_and_segmentation(tmp_path):
    graph = import_graph(
        tmp_path,
        {
            "nodes": [
                {
                    "id": 1,
                    "type": "ResolutionPreset",
                    "properties": {"resolutionPresetState": {"width": 1024, "height": 1536}},
                },
                {
                    "id": 2,
                    "type": "EmptyFlux2LatentImage",
                    "inputs": [
                        {**widget("width"), "link": 1},
                        {**widget("height"), "link": 2},
                        widget("batch_size"),
                    ],
                    "widgets_values": [512, 512, 1],
                },
                {"id": 3, "type": "CLIPTextEncode", "widgets_values": ["mask"]},
                {"id": 4, "type": "SAM3_Detect", "inputs": [{"name": "conditioning", "link": 3}]},
                {"id": 5, "type": "SeedVR2Conditioning"},
                {
                    "id": 6,
                    "type": "KSampler",
                    "inputs": [{"name": "positive", "link": 4}],
                    "widgets_values": [42, "randomize", 1, 1, "euler", "simple", 1],
                },
                {
                    "id": 7,
                    "type": "KSampler",
                    "widgets_values": [101, "fixed", 25, 2.5, "euler", "simple", 1],
                },
                {"id": 8, "type": "Save Image (LoraManager)"},
                {"id": 9, "type": "PreviewImage", "inputs": [{"name": "images", "link": 5}]},
            ],
            "links": [
                [1, 1, 0, 2, 0],
                [2, 1, 1, 2, 1],
                [3, 3, 0, 4, 0],
                [4, 5, 0, 6, 0],
                [5, 8, 0, 9, 0],
            ],
        },
    )
    bindings = infer_bindings(graph)
    assert bindings["seed"] == ["7::seed"]
    assert bindings["width"] == ["2::width#"]
    assert "positive" not in bindings
    assert [v["node_id"] for v in image_output_nodes(graph)] == ["8", "9"]
    updated = compile_graph(
        graph,
        {"bindings": bindings, "width": 832, "steps": 30},
        {"body": "new", "prefix": "", "suffix": "", "positive": "new", "seed": 11},
    )
    assert updated["6"] == graph["6"]
    assert updated["3"] == graph["3"]
    assert updated["7"]["inputs"]["steps"] == 30
    assert json.loads(updated["1"]["inputs"]["resolution_json"])["width"] == 832


@pytest.mark.parametrize(
    ("node", "reason"),
    [
        ({"id": 7, "type": "Unknown", "widgets_values": ["x", True]}, "控件"),
        (
            {
                "id": 7,
                "type": "Unknown",
                "inputs": [widget("api_key")],
                "widgets_values": ["sensitive"],
            },
            "凭据",
        ),
        ({"id": 7, "type": "GetNode", "widgets_values": ["unknown"]}, "SetNode"),
        ({"id": 7, "type": "PreviewImage", "inputs": [{"name": "images", "link": 3}]}, "丢失"),
    ],
)
def test_ambiguous_import_does_not_leave_broken_profiles(tmp_path, node, reason):
    with pytest.raises(WorkflowProfileError, match=reason):
        import_graph(tmp_path, {"nodes": [node]})
    assert not list(tmp_path.rglob("profile.json"))


def test_subgraph_recursion_and_duplicate_inputs_are_rejected(tmp_path):
    canvas = saved_canvas()
    canvas["definitions"]["subgraphs"][0]["nodes"][0]["type"] = "scope"
    with pytest.raises(WorkflowProfileError, match="循环"):
        import_graph(tmp_path, canvas)
    canvas = saved_canvas()
    canvas["links"].append([4, 1, 0, 2, 0])
    with pytest.raises(WorkflowProfileError, match="重复"):
        import_graph(tmp_path, canvas)


def test_reused_primitive_cannot_expand_beyond_profile_size_limit(tmp_path):
    nodes = [{"id": 1, "type": "PrimitiveNode", "widgets_values": ["a" * 600_000]}]
    links = []
    for key in range(2, 3 + MAX_WORKFLOW_BYTES // 600_000):
        nodes.append(
            {"id": key, "type": "CLIPTextEncode", "inputs": [{"name": "text", "link": key}]}
        )
        links.append([key, 1, 0, key, 0])
    with pytest.raises(WorkflowProfileError, match="展开后"):
        import_graph(tmp_path, {"nodes": nodes, "links": links})
    assert not list(tmp_path.rglob("profile.json"))


@pytest.mark.parametrize("value", ["../name", "/name", r"D:\name", "batch/date/name"])
def test_import_keeps_output_names_under_the_model_folder(tmp_path, value):
    node = {"id": 1, "type": "SaveImage", "widgets_values": [value]}
    saved = import_graph(tmp_path, {"nodes": [node]})
    assert saved["1"]["inputs"]["filename_prefix"] == "Anima/name"
