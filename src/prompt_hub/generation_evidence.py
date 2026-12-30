"""Assemble output evidence, sampling stages and final prompt attribution."""

from __future__ import annotations

import json
import re
from collections.abc import Mapping
from typing import Any

from prompt_hub.generation_graph import (
    _is_output,
    _items,
    _mapping,
    _number,
    _reference,
    _SavedGraph,
    _type,
)
from prompt_hub.generation_loras import _append_lora_records
from prompt_hub.generation_schemas import (
    BYPASS_MODE,
    CONSTANT_FIELDS,
    MAX_GENERATION_STAGES,
    MAX_GRAPH_LINKS,
    MAX_GRAPH_NODES,
    MAX_SUBGRAPH_DEPTH,
    MAX_TEXT_LENGTH,
    MAX_VALUE_DEPTH,
    MODEL_SCHEMAS,
    MUTED_MODE,
    POSTPROCESS_SAMPLERS,
    SAMPLER_TYPES,
    SAMPLING_FIELDS,
    TRIGGER_ORIGINAL_WIDGET_INDEX,
    TRIGGER_ROWS_WIDGET_INDEX,
    UNKNOWN,
    WIDGET_SCHEMAS,
)
from prompt_hub.saved_lora_metadata import inspect_saved_loras

__all__ = [
    "BYPASS_MODE",
    "EXTRACTOR_VERSION",
    "MAX_GRAPH_LINKS",
    "MAX_GRAPH_NODES",
    "MAX_SUBGRAPH_DEPTH",
    "MUTED_MODE",
    "WIDGET_SCHEMAS",
    "inspect_generation_evidence",
]

EXTRACTOR_VERSION = 4


def _seed(value: Any) -> str | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int) and 0 <= value < 2**64:
        return str(value)
    if isinstance(value, str) and re.fullmatch(r"\d{1,20}", value) and int(value) < 2**64:
        return str(int(value))
    return None


def _node_models(node_id: str, node: Mapping[str, Any], graph: _SavedGraph) -> list[dict[str, Any]]:
    schema = MODEL_SCHEMAS.get(_type(node))
    if schema is None:
        return []
    field, kind = schema
    fields = [field]
    if _type(node) in {"dualcliploader", "triplecliploader"}:
        fields.append("clip_name2")
    if _type(node) == "triplecliploader":
        fields.append("clip_name3")
    result = []
    for key in fields:
        value = graph.resolve(_mapping(node.get("inputs")).get(key, UNKNOWN))
        if isinstance(value, str) and value.strip():
            result.append(
                {
                    "name": value[:1000],
                    "kind": kind,
                    "node_id": node_id,
                    "node_type": node["class_type"],
                }
            )
    return result


def _conditioning_nodes(graph: _SavedGraph, value: Any, polarity: str) -> set[str]:
    selected, visited, pending = set(), set(), [value]
    encoders = {
        "cliptextencode",
        "pclazytextencode",
        "cliptextencodesdxl",
        "cliptextencodeflux",
        "impactwildcardencode",
        "impactwildcardprocessor",
        "textencodeqwenimage21",
    }
    while pending and len(visited) < MAX_GRAPH_NODES:
        ref = _reference(pending.pop())
        if ref is None or ref in visited or ref[0] not in graph.nodes:
            continue
        visited.add(ref)
        node = graph.nodes[ref[0]]
        if node.get("mode", 0) != 0:
            continue
        selected.add(ref[0])
        if _type(node) in encoders:
            continue
        inputs = _mapping(node.get("inputs"))
        if _type(node) == "tobasicpipe":
            pending.append(inputs.get(polarity, UNKNOWN))
        else:
            pending.extend(graph.dependencies(*ref))
    return selected


def _prompt_roles(graph: _SavedGraph, selected: set[str]) -> dict[str, set[str]]:
    roles: dict[str, set[str]] = {}
    for node_id in selected:
        inputs = _mapping(graph.nodes[node_id].get("inputs"))
        for polarity in ("positive", "negative"):
            if polarity in inputs:
                for dependency in _conditioning_nodes(graph, inputs[polarity], polarity):
                    roles.setdefault(dependency, set()).add(polarity)
    for node_id in selected:
        node = graph.nodes[node_id]
        fields = {}
        if _type(node) == "textencodeqwenimage21":
            fields = {"prompt": {"positive"}, "negative_prompt": {"negative"}}
        elif _type(node) in {"cliptextencode", "pclazytextencode"}:
            fields = {"text": roles.get(node_id, {"unknown"})}
        for field, polarities in fields.items():
            for dependency in graph.walk([_mapping(node.get("inputs")).get(field, UNKNOWN)]):
                roles.setdefault(dependency, set()).update(polarities)
    return roles


def _node_prompts(
    node_id: str, node: Mapping[str, Any], graph: _SavedGraph, roles: Mapping[str, set[str]]
) -> list[dict[str, Any]]:
    inputs = _mapping(node.get("inputs"))
    kind = _type(node)
    fields = []
    if _is_output(node):
        fields = [(key, key) for key in ("positive", "negative")]
    elif kind == "textencodeqwenimage21":
        fields = [("prompt", "positive"), ("negative_prompt", "negative")]
    elif kind in {"cliptextencode", "pclazytextencode", "cliptextencodesdxl", "cliptextencodeflux"}:
        fields = [
            (key, role)
            for key in ("text", "text_g", "text_l", "clip_l", "t5xxl")
            for role in sorted(roles.get(node_id, {"unknown"}))
        ]
    elif kind in {"impactwildcardencode", "impactwildcardprocessor"}:
        fields = [("populated_text", role) for role in sorted(roles.get(node_id, {"unknown"}))]
        graph.warnings.add("通配词文本为保存时的 populated_text，不能证明本次运行展开结果。")
    elif (
        kind in {"string literal", "primitivestring", "primitivestringmultiline"}
        and node_id in roles
    ):
        fields = [(CONSTANT_FIELDS[kind], role) for role in sorted(roles[node_id])]
        graph.warnings.add("提示词包含保存的文本组件；动态组合未解析时不能当作完整最终 Prompt。")
    result = []
    for key, polarity in fields:
        text = graph.resolve(inputs.get(key, UNKNOWN))
        if isinstance(text, str) and text.strip():
            record = {"polarity": polarity, "text": text[:MAX_TEXT_LENGTH], "node_id": node_id}
            if record not in result:
                result.append(record)
    return result


def _unique_sampling_value(graph: _SavedGraph, selected: set[str], kind: str, field: str) -> Any:
    candidates = [
        graph.resolve(_mapping(graph.nodes[key].get("inputs")).get(field, UNKNOWN))
        for key in selected
        if _type(graph.nodes[key]) == kind and graph.nodes[key].get("mode", 0) == 0
    ]
    values = [value for value in candidates if value is not UNKNOWN]
    if values and all(value == values[0] for value in values):
        return values[0]
    if len(values) > 1:
        graph.warnings.add("采样链存在多个参数来源，未将不同阶段合并为一组参数。")
    return UNKNOWN


def _node_sampling(
    node_id: str, node: Mapping[str, Any], graph: _SavedGraph
) -> dict[str, Any] | None:
    kind = _type(node)
    if kind not in SAMPLER_TYPES:
        return None
    inputs = _mapping(node.get("inputs"))
    values = {key: graph.resolve(inputs.get(key, UNKNOWN)) for key in SAMPLING_FIELDS}
    if values["seed"] is UNKNOWN:
        values["seed"] = graph.resolve(inputs.get("noise_seed", UNKNOWN))
    dependencies = graph.walk([[node_id, 0]])
    if kind in {"samplercustom", "samplercustomadvanced"}:
        sources = {
            "seed": ("randomnoise", "noise_seed"),
            "cfg": ("cfgguider", "cfg"),
            "sampler_name": ("ksamplerselect", "sampler_name"),
            "scheduler": ("basicscheduler", "scheduler"),
            "steps": ("basicscheduler", "steps"),
            "denoise": ("basicscheduler", "denoise"),
        }
        for key, (source_type, field) in sources.items():
            if values[key] is UNKNOWN:
                values[key] = _unique_sampling_value(graph, dependencies, source_type, field)
    record = {
        "seed": _seed(values["seed"]),
        "steps": _number(values["steps"]),
        "cfg": _number(values["cfg"]),
        "sampler_name": values["sampler_name"][:1000]
        if isinstance(values["sampler_name"], str)
        else None,
        "scheduler": values["scheduler"][:1000] if isinstance(values["scheduler"], str) else None,
        "denoise": _number(values["denoise"]),
        "node_id": node_id,
    }
    latent = inputs.get("latent_image", inputs.get("samples", UNKNOWN))
    latent_nodes = graph.walk([latent])
    sizes = []
    for key in latent_nodes:
        source = graph.nodes[key]
        if (
            _type(source)
            not in {"emptylatentimage", "emptysd3latentimage", "emptyqnimage21latentimage"}
            or source.get("mode", 0) != 0
        ):
            continue
        dimensions = tuple(
            _number(graph.resolve(_mapping(source.get("inputs")).get(field, UNKNOWN)))
            for field in ("width", "height")
        )
        if all(isinstance(value, int) and value > 0 for value in dimensions):
            sizes.append(dimensions)
    if sizes and all(size == sizes[0] for size in sizes):
        record["width"], record["height"] = sizes[0]
    return record


def inspect_generation_evidence(
    prompt: Any,
    workflow: Any,
    *,
    parameters: str = "",
    saved_metadata: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Read saved graphs as evidence; do not execute custom nodes or infer from pixels."""
    graph = _SavedGraph(prompt, workflow, max_links=MAX_GRAPH_LINKS)
    result: dict[str, Any] = {
        "extractor_version": EXTRACTOR_VERSION,
        "status": "unavailable",
        "scope": "none",
        "loras": [],
        "candidate_loras": [],
        "models": [],
        "prompts": [],
        "sampling": [],
        "unknown_lora_nodes": [],
        "warnings": [],
    }
    if not graph.nodes:
        result["warnings"] = ["没有可识别的节点记录，不能从画面反推实际 LoRA 组合。"]
        result["final_generation"] = _final_generation(graph, [], parameters, saved_metadata)
        return result
    roots = [
        key for key, node in graph.nodes.items() if _is_output(node) and node.get("mode", 0) == 0
    ]
    selected = graph.walk([[key, 0] for key in roots]) if roots else set(graph.nodes)
    usages = [graph.lora_usage(root) for root in roots]
    roles = _prompt_roles(graph, selected)
    for node_id in sorted(selected):
        node = graph.nodes[node_id]
        if node.get("mode", 0) != 0:
            continue
        node_type = str(node["class_type"])
        if "lora" in node_type.casefold():
            _append_lora_records(node_id, node, graph, result, usages)
        result["models"].extend(_node_models(node_id, node, graph))
        result["prompts"].extend(_node_prompts(node_id, node, graph, roles))
        sampling = _node_sampling(node_id, node, graph)
        if sampling:
            result["sampling"].append(sampling)
    graph.warnings.add("记录来自图片保存的节点图；条件节点、动态展开和运行时替换仍需核对。")
    if not roots:
        graph.warnings.add("未识别到图像输出连接，以下仅为保存的节点记录，不能确认参与了出图。")
    if result["unknown_lora_nodes"]:
        graph.warnings.add("存在未识别的 LoRA 节点，列表可能不完整。")
    if result["candidate_loras"]:
        graph.warnings.add("存在未确认的 LoRA 候选记录，未计入已使用列表。")
    result.update(
        status="saved_workflow" if graph.gui else "saved_api_prompt",
        scope="output_connected" if roots else "saved_nodes",
        warnings=sorted(graph.warnings),
    )
    result["final_generation"] = _final_generation(graph, roots, parameters, saved_metadata)
    return result


def _exact_combine(
    graph: _SavedGraph, node: Mapping[str, Any], seen: tuple[tuple[str, int], ...]
) -> Any:
    inputs = _mapping(node.get("inputs"))
    kind = _type(node)
    fields = (
        ("string_a", "string_b", "delimiter")
        if kind == "stringconcatenate"
        else ("text_a", "text_b", "text_c")
    )
    values = {field: _exact_text(graph, inputs.get(field, ""), seen) for field in fields}
    if not all(isinstance(value, str) for value in values.values()):
        return UNKNOWN
    controls = {key: graph.resolve(inputs.get(key, UNKNOWN)) for key in ("action", "tidy_tags")}
    if kind == "stringconcatenate":
        return (values["string_a"] + values["delimiter"] + values["string_b"])[:MAX_TEXT_LENGTH]
    if controls["action"] != "append" or controls["tidy_tags"] not in ("yes", "no"):
        return UNKNOWN
    text = (", " if controls["tidy_tags"] == "yes" else "").join(
        item for item in values.values() if item
    )
    if controls["tidy_tags"] == "yes":
        text = re.sub(r"\s{2,}", " ", text)
        text = text.replace(" ,", ",")
        text = re.sub(r",{2,}", ",", text).strip()
    return text[:MAX_TEXT_LENGTH]


def _unwrap(value: Any) -> Any:
    return value.get("__value__", UNKNOWN) if isinstance(value, Mapping) else value


def _exact_trigger(
    graph: _SavedGraph, node: Mapping[str, Any], seen: tuple[tuple[str, int], ...]
) -> Any:
    inputs = _mapping(node.get("inputs"))
    widgets = _items(node.get("widgets_values"), 100)
    original = inputs.get(
        "orinalMessage",
        widgets[TRIGGER_ORIGINAL_WIDGET_INDEX]
        if len(widgets) > TRIGGER_ORIGINAL_WIDGET_INDEX
        else "",
    )
    original = _exact_text(graph, _unwrap(original), seen)
    override = _exact_text(graph, _unwrap(inputs.get("trigger_words", "")), seen)
    if not isinstance(original, str) or not isinstance(override, str):
        return UNKNOWN

    def normalized(text: str) -> set[str]:
        return {item.strip() for item in text.split(",") if item.strip()}

    if override and normalized(override) != normalized(original):
        return override
    rows = _unwrap(
        inputs.get(
            "toggle_trigger_words",
            widgets[TRIGGER_ROWS_WIDGET_INDEX] if len(widgets) > TRIGGER_ROWS_WIDGET_INDEX else [],
        )
    )
    if isinstance(rows, str):
        try:
            rows = json.loads(rows)
        except json.JSONDecodeError:
            rows = UNKNOWN
    if not rows:
        return original
    if not isinstance(rows, list) or inputs.get("allow_strength_adjustment", False) is not False:
        return UNKNOWN
    if any(
        not isinstance(row, Mapping) or "items" in row or not isinstance(row.get("text"), str)
        for row in rows[:100]
    ):
        return UNKNOWN
    return ", ".join(
        row["text"].strip()
        for row in rows[:100]
        if row.get("active", False) and row["text"].strip()
    )


def _exact_text(graph: _SavedGraph, value: Any, seen: tuple[tuple[str, int], ...] = ()) -> Any:
    ref = _reference(value)
    if ref is None:
        return value if isinstance(value, str) and len(value) < MAX_TEXT_LENGTH else UNKNOWN
    if ref[0] not in graph.nodes or ref in seen or len(seen) >= MAX_VALUE_DEPTH:
        return UNKNOWN
    node = graph.nodes[ref[0]]
    kind = _type(node)
    inputs = _mapping(node.get("inputs"))
    path = (*seen, ref)
    result = UNKNOWN
    if node.get("mode", 0) in {0, BYPASS_MODE}:
        if kind in CONSTANT_FIELDS:
            result = _exact_text(graph, inputs.get(CONSTANT_FIELDS[kind], UNKNOWN), path)
        elif kind in {"stringconcatenate", "stringfunction|pysssss"}:
            result = _exact_combine(graph, node, path)
        elif kind == "triggerword toggle (loramanager)":
            result = _exact_trigger(graph, node, path)
        elif kind == "promptselector" and inputs.get("selected_prompts") == "":
            result = _exact_text(graph, inputs.get("prefix_prompt", ""), path)
        elif (
            "_outputs" in node
            or kind
            in {
                "@boundary",
                "reroute",
                "showtext|pysssss",
                "comfyswitchnode",
                "switch string [crystools]",
                "any switch (rgthree)",
            }
            or node.get("mode", 0) == BYPASS_MODE
        ):
            refs = graph.dependencies(*ref)
            if len(refs) == 1:
                result = _exact_text(graph, refs[0], path)
    return result if isinstance(result, str) and len(result) < MAX_TEXT_LENGTH else UNKNOWN


def _empty_final_prompt(status: str = "unavailable") -> dict[str, Any]:
    return {"text": None, "status": status, "source": None}


def _stage_prompt(
    graph: _SavedGraph, stage_id: str, polarity: str, usage: Mapping[str, Any]
) -> dict[str, Any]:
    refs, certain = graph.stage_roots(stage_id, polarity)
    encoders: set[str] = set()
    for ref in refs:
        encoders.update(
            key
            for key in _conditioning_nodes(graph, ref, polarity)
            if _type(graph.nodes[key])
            in {
                "cliptextencode",
                "pclazytextencode",
                "cliptextencodesdxl",
                "cliptextencodeflux",
                "textencodeqwenimage21",
                "impactwildcardencode",
            }
        )
    if not certain or len(encoders) > 1:
        return _empty_final_prompt("ambiguous")
    if not encoders:
        return _empty_final_prompt()
    node_id = next(iter(encoders))
    if not _mapping(usage.get(node_id)).get("confirmed"):
        return _empty_final_prompt("ambiguous")
    node = graph.nodes[node_id]
    kind = _type(node)
    fields = (
        [polarity + "_prompt" if polarity == "negative" else "prompt"]
        if kind == "textencodeqwenimage21"
        else [
            key for key in ("text", "text_g", "text_l", "clip_l", "t5xxl") if key in node["inputs"]
        ]
    )
    if kind == "impactwildcardencode" or len(fields) != 1:
        return _empty_final_prompt("ambiguous" if len(fields) > 1 else "unavailable")
    field = fields[0]
    text = _exact_text(graph, node["inputs"][field])
    if not isinstance(text, str):
        return _empty_final_prompt()
    return {
        "text": text,
        "status": "exact",
        "source": {
            "node_id": node_id,
            "port": 0,
            "field": field,
            "kind": "saved_conditioning_input",
        },
    }


def _saved_exports(parameters: str) -> dict[str, Any]:
    result: dict[str, Any] = {"positive": None, "negative": None}
    if not isinstance(parameters, str) or not parameters.strip():
        return result
    value = parameters[:200_000]
    positive = re.match(
        r"\s*(.*?)(?=\r?\n(?:Negative prompt|Steps):|$)", value, re.IGNORECASE | re.DOTALL
    )
    negative = re.search(
        r"Negative prompt:[ \t]*(.*?)(?:\r?\nSteps:|$)", value, re.IGNORECASE | re.DOTALL
    )
    for polarity, match in (("positive", positive), ("negative", negative)):
        if match:
            result[polarity] = {
                "text": match.group(1).strip(),
                "status": "saved_export",
                "source": {"kind": "png_parameters"},
            }
    return result


def _stage_context(
    graph: _SavedGraph, stage_id: str
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    usage: dict[str, dict[str, Any]] = {}
    for field in ("model", "positive", "negative"):
        refs, certain = graph.stage_roots(stage_id, field)
        for key, entry in graph.lora_usage(stage_id, roots=refs, all_nodes=True).items():
            target = usage.setdefault(key, {"confirmed": set(), "candidate": set(), "reason": ""})
            target["confirmed" if certain else "candidate"].update(entry["confirmed"])
            target["candidate"].update(entry["candidate"])
            target["reason"] = (
                target["reason"]
                or entry["reason"]
                or ("" if certain else "BasicPipe 组件分支无法确认")
            )
    models = [
        item
        for key in sorted(usage)
        if 0 in usage[key]["confirmed"]
        for item in _node_models(key, graph.nodes[key], graph)
    ]
    return models, usage


def _stage_family(models: list[dict[str, Any]]) -> str | None:
    return (
        "krea2"
        if any(
            re.search(r"krea[ _-]?2", item["name"], re.IGNORECASE)
            for item in models
            if item["kind"] in {"checkpoint", "diffusion_model"}
        )
        else None
    )


def _stage_output_port(node: Mapping[str, Any]) -> int:
    return 1 if _type(node) in {"impactksamplerbasicpipe", "impactksampleradvancedbasicpipe"} else 0


def _select_final_stage(
    graph: _SavedGraph, roots: list[str]
) -> tuple[str | None, list[dict[str, Any]], str]:
    if not roots:
        return None, [], "unavailable"
    graph.usage_visit_count = 0
    paths = [graph.lora_usage(root, all_nodes=True) for root in roots]
    identifiers = {
        key
        for usage in paths
        for key in usage
        if _type(graph.nodes[key]) in SAMPLER_TYPES
        and graph.nodes[key].get("mode", 0) == 0
        and _stage_output_port(graph.nodes[key])
        in usage[key]["confirmed"] | usage[key]["candidate"]
    }
    if len(identifiers) > MAX_GENERATION_STAGES:
        graph.warnings.add("采样阶段数量超过识别上限，未猜测最终阶段。")
        return None, [], "ambiguous"
    stages: list[dict[str, Any]] = []
    for key in sorted(identifiers):
        models, _ = _stage_context(graph, key)
        role = "postprocess" if _type(graph.nodes[key]) in POSTPROCESS_SAMPLERS else "generation"
        stages.append(
            {
                "stage_id": key,
                "node_type": graph.nodes[key]["class_type"],
                "kind": role,
                "model_family": _stage_family(models),
                "selected": False,
            }
        )
    candidates = [item["stage_id"] for item in stages if item["kind"] == "generation"]
    krea = [
        item["stage_id"]
        for item in stages
        if item["kind"] == "generation" and item["model_family"] == "krea2"
    ]
    candidates = krea or candidates
    ancestors = {
        key: graph.walk([[key, _stage_output_port(graph.nodes[key])]]) for key in candidates
    }
    terminal = [
        key
        for key in candidates
        if not any(key in ancestors[other] for other in candidates if other != key)
    ]
    certain = (
        len(roots) == 1
        and len(terminal) == 1
        and _stage_output_port(graph.nodes[terminal[0]]) in paths[0][terminal[0]]["confirmed"]
    )
    if not certain:
        return None, stages, "ambiguous" if candidates else "unavailable"
    selected = terminal[0]
    for item in stages:
        item["selected"] = item["stage_id"] == selected
    return selected, stages, "partial"


def _final_generation(
    graph: _SavedGraph,
    roots: list[str],
    parameters: str,
    saved_metadata: Mapping[str, Any] | None,
) -> dict[str, Any]:
    stage_id, stages, status = _select_final_stage(graph, roots)
    saved_loras, lora_source = inspect_saved_loras(parameters, saved_metadata)
    result: dict[str, Any] = {
        "status": status,
        "stage_id": stage_id,
        "model_family": None,
        "sampler": None,
        "models": [],
        "loras": saved_loras,
        "lora_source": lora_source,
        "candidate_loras": [],
        "positive": _empty_final_prompt("ambiguous" if status == "ambiguous" else "unavailable"),
        "negative": _empty_final_prompt("ambiguous" if status == "ambiguous" else "unavailable"),
        "saved_export_prompts": {"positive": None, "negative": None},
        "stages": stages,
        "warnings": [],
    }
    if not graph.nodes:
        result["saved_export_prompts"] = _saved_exports(parameters)
    if not stage_id:
        return result
    models, usage = _stage_context(graph, stage_id)
    result.update(
        models=models,
        model_family=_stage_family(models),
        sampler=_node_sampling(stage_id, graph.nodes[stage_id], graph),
    )
    for polarity in ("positive", "negative"):
        result[polarity] = _stage_prompt(graph, stage_id, polarity, usage)
    result["saved_export_prompts"] = _saved_exports(parameters)
    result["status"] = (
        "resolved"
        if all(result[polarity]["status"] == "exact" for polarity in ("positive", "negative"))
        else "partial"
    )
    if result["status"] == "partial":
        result["warnings"].append(
            "部分最终编码输入无法从保存记录完整还原；未拼接节点组件或执行动态节点。"
        )
    if any(result["saved_export_prompts"].values()):
        result["warnings"].append(
            "PNG 导出提示词是保存节点写入的文本，可能含格式标签，不能冒充精确编码输入。"
        )
    return result
