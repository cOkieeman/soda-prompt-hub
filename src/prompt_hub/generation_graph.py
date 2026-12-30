"""Normalize saved graphs and follow connections without executing workflow nodes."""

from __future__ import annotations

import math
import re
from collections.abc import Mapping
from typing import Any

from prompt_hub.generation_schemas import (
    BASIC_PIPE_SAMPLER_VAE_PORT,
    BYPASS_MODE,
    CONSTANT_FIELDS,
    GUI_LINK_LENGTH,
    LINK_INPUT_LENGTH,
    MAX_GRAPH_NODES,
    MAX_NUMERIC_TEXT_LENGTH,
    MAX_SUBGRAPH_DEPTH,
    MAX_TEXT_LENGTH,
    MAX_VALUE_DEPTH,
    MUTED_MODE,
    OUTPUT_FIELDS,
    PIPE_FIELDS,
    SAMPLER_TYPES,
    STANDARD_LORA_TYPES,
    TRIGGER_ROWS_WIDGET_INDEX,
    UNKNOWN,
    WIDGET_SCHEMAS,
)


def _type(node: Mapping[str, Any]) -> str:
    return str(node.get("class_type", "")).casefold()


def _mapping(value: Any) -> Mapping[str, Any]:
    return value if isinstance(value, Mapping) else {}


def _items(value: Any, limit: int) -> list[Any]:
    return value[:limit] if isinstance(value, list) else []


def _reference(value: Any) -> tuple[str, int] | None:
    if (
        isinstance(value, (list, tuple))
        and len(value) == LINK_INPUT_LENGTH
        and isinstance(value[0], (str, int))
        and not isinstance(value[0], bool)
        and isinstance(value[1], int)
        and not isinstance(value[1], bool)
    ):
        return str(value[0]), value[1]
    return None


def _is_output(node: Mapping[str, Any]) -> bool:
    compact = _type(node).replace(" ", "").replace("_", "")
    return compact.startswith(("saveimage", "imagesaver", "previewimage"))


def _gui_link(value: Any) -> tuple[Any, Any, Any, Any] | None:
    if isinstance(value, list) and len(value) >= GUI_LINK_LENGTH:
        return value[1], value[2], value[3], value[4]
    if isinstance(value, Mapping) and all(
        key in value for key in ("origin_id", "origin_slot", "target_id", "target_slot")
    ):
        return value["origin_id"], value["origin_slot"], value["target_id"], value["target_slot"]
    return None


def _widget_inputs(node: Mapping[str, Any], warnings: set[str]) -> dict[str, Any]:
    widgets = node.get("widgets_values", [])
    if isinstance(widgets, Mapping):
        return dict(widgets)
    if not isinstance(widgets, list):
        return {}
    schema = WIDGET_SCHEMAS.get(str(node.get("type", "")).casefold())
    if schema is not None:
        return {key: value for key, value in zip(schema, widgets, strict=False) if key}
    declared = [
        item
        for item in _items(node.get("inputs"), MAX_GRAPH_NODES)
        if isinstance(item, Mapping) and isinstance(item.get("widget"), Mapping)
    ]
    if len(declared) != len(widgets):
        return {}
    result = {}
    for item, value in zip(declared, widgets, strict=True):
        data_type = str(item.get("type", ""))
        valid = True
        if data_type == "BOOLEAN":
            valid = isinstance(value, bool)
        elif data_type in {"INT", "FLOAT"}:
            valid = _number(value) is not None
        elif data_type in {"STRING", "COMBO"}:
            valid = isinstance(value, str)
        if valid:
            result[str(item.get("name", ""))] = value
        else:
            warnings.add("部分 widget 与声明类型不一致，已忽略可能过时的静态值。")
    return result


class _SavedGraph:
    def __init__(self, prompt: Any, workflow: Any, *, max_links: int) -> None:
        self.max_links = max_links
        self.nodes: dict[str, dict[str, Any]] = {}
        self.warnings: set[str] = set()
        self.link_count = 0
        self.usage_visit_count = 0
        self.gui = True
        if isinstance(prompt, Mapping):
            for key, value in list(prompt.items())[:MAX_GRAPH_NODES]:
                if isinstance(value, Mapping) and value.get("class_type"):
                    self.nodes[str(key)] = {**value, "inputs": dict(_mapping(value.get("inputs")))}
            if len(prompt) > MAX_GRAPH_NODES:
                self.warnings.add("节点数量超过识别上限，记录可能不完整。")
        if self.nodes:
            self.gui = False
            return
        definitions = _mapping(_mapping(workflow).get("definitions")).get("subgraphs", [])
        self.definitions = {
            str(item["id"]): item
            for item in _items(definitions, MAX_GRAPH_NODES)
            if isinstance(item, Mapping) and "id" in item
        }
        self._flatten(_mapping(workflow), "", {}, (), 0)

    def _add(self, key: str, node: dict[str, Any]) -> bool:
        if len(self.nodes) >= MAX_GRAPH_NODES:
            self.warnings.add("节点数量超过识别上限，记录可能不完整。")
            return False
        self.nodes[key] = node
        return True

    def _graph_links(
        self,
        graph: Mapping[str, Any],
        prefix: str,
        boundaries: Mapping[int, Any],
    ) -> tuple[dict[str, dict[int, Any]], dict[int, Any]]:
        incoming: dict[str, dict[int, Any]] = {}
        outputs = {}
        for raw_link in _items(graph.get("links"), self.max_links):
            if self.link_count >= self.max_links:
                self.warnings.add("连接数量超过识别上限，记录可能不完整。")
                break
            self.link_count += 1
            link = _gui_link(raw_link)
            if link is None:
                continue
            origin, origin_slot, target, target_slot = link
            if not isinstance(origin_slot, int) or not isinstance(target_slot, int):
                continue
            source_id = f"{prefix}{origin}"
            if str(origin) == "-10":
                source_id = f"{prefix}@input:{origin_slot}"
                self._add(
                    source_id,
                    {
                        "class_type": "@boundary",
                        "inputs": {"value": boundaries.get(origin_slot, UNKNOWN)},
                    },
                )
            source = [source_id, origin_slot if str(origin) != "-10" else 0]
            if str(target) == "-20":
                outputs[target_slot] = source
            else:
                incoming.setdefault(str(target), {})[target_slot] = source
        if isinstance(graph.get("links"), list) and len(graph["links"]) > self.max_links:
            self.warnings.add("连接数量超过识别上限，记录可能不完整。")
        return incoming, outputs

    def _flatten(
        self,
        graph: Mapping[str, Any],
        prefix: str,
        boundaries: Mapping[int, Any],
        ancestry: tuple[str, ...],
        parent_mode: Any,
    ) -> dict[int, Any]:
        if len(self.nodes) >= MAX_GRAPH_NODES:
            self.warnings.add("节点数量超过识别上限，记录可能不完整。")
            return {}
        incoming, outputs = self._graph_links(graph, prefix, boundaries)
        wrappers = []
        for raw in _items(graph.get("nodes"), MAX_GRAPH_NODES):
            if not isinstance(raw, Mapping) or "id" not in raw or not raw.get("type"):
                continue
            node_id = f"{prefix}{raw['id']}"
            inputs = _widget_inputs(raw, self.warnings)
            links = incoming.get(str(raw["id"]), {})
            declarations = _items(raw.get("inputs"), MAX_GRAPH_NODES)
            for slot, source in links.items():
                declaration = declarations[slot] if 0 <= slot < len(declarations) else {}
                key = str(_mapping(declaration).get("name", f"@input:{slot}"))
                inputs[key] = source
            mode = parent_mode if parent_mode in {MUTED_MODE, BYPASS_MODE} else raw.get("mode", 0)
            if (
                not isinstance(mode, int)
                or isinstance(mode, bool)
                or mode not in {0, MUTED_MODE, BYPASS_MODE}
            ):
                self.warnings.add("存在未知的节点模式，未将其内容视为启用记录。")
                mode = 1
            normalized = {
                **raw,
                "class_type": raw["type"],
                "inputs": inputs,
                "mode": mode,
                "_links": links,
                "_input_declarations": declarations,
            }
            if not self._add(node_id, normalized):
                break
            definition_id = str(raw["type"])
            if definition_id in self.definitions:
                boundary_values = {
                    index: inputs.get(str(_mapping(item).get("name", "")), UNKNOWN)
                    for index, item in enumerate(declarations)
                }
                boundary_values.update(links)
                wrappers.append((node_id, definition_id, boundary_values, mode))
        for node_id, definition_id, values, mode in wrappers:
            if definition_id in ancestry or len(ancestry) >= MAX_SUBGRAPH_DEPTH:
                self.warnings.add("子图存在循环或超过深度上限，未展开的部分保留为未知。")
                self.nodes[node_id]["_outputs"] = {}
                continue
            self.nodes[node_id]["_outputs"] = self._flatten(
                self.definitions[definition_id],
                f"{node_id}/",
                values,
                (*ancestry, definition_id),
                mode,
            )
        return outputs

    def _switch_values(self, node: Mapping[str, Any]) -> list[Any] | None:
        inputs = _mapping(node.get("inputs"))
        kind = _type(node)
        if kind in {"comfyswitchnode", "switch string [crystools]"}:
            flag = self.resolve(inputs.get("switch", inputs.get("boolean", UNKNOWN)))
            if isinstance(flag, bool):
                return [inputs.get("on_true" if flag else "on_false", UNKNOWN)]
            self.warnings.add("条件分支无法从保存记录确定，列出的分支仅为候选。")
            return [inputs.get("on_false", UNKNOWN), inputs.get("on_true", UNKNOWN)]
        if kind == "any switch (rgthree)":
            candidates = [value for key, value in inputs.items() if key.startswith("any_")]
            candidates = [
                value
                for value in candidates
                if value is not None
                and not (
                    (ref := _reference(value))
                    and self.nodes.get(ref[0], {}).get("mode", 0) == MUTED_MODE
                )
            ]
            for index, value in enumerate(candidates):
                ref = _reference(value)
                if ref and self.nodes.get(ref[0], {}).get("mode", 0) == MUTED_MODE:
                    continue
                resolved = self.resolve(value)
                if resolved is UNKNOWN:
                    if len(candidates[index:]) > 1:
                        self.warnings.add("Any Switch 的运行时空值无法确认，后续连接仅为候选。")
                    return candidates[index:]
                if resolved is not None:
                    return [value]
            return []
        return None

    def dependencies(self, node_id: str, port: int = 0) -> list[Any]:
        node = self.nodes[node_id]
        if node.get("mode", 0) == MUTED_MODE:
            return []
        if node.get("mode", 0) == BYPASS_MODE:
            return [self._bypass_value(node, port)]
        if "_outputs" in node and node.get("mode", 0) != BYPASS_MODE:
            return [node["_outputs"].get(port, UNKNOWN)]
        if _type(node) == "@boundary":
            return [node["inputs"]["value"]]
        switched = self._switch_values(node)
        if switched is not None:
            return switched
        inputs = _mapping(node.get("inputs"))
        values = list(inputs.values())
        if _is_output(node):
            image_keys = [key for key in inputs if key in {"images", "image"}]
            if image_keys:
                values = [inputs[key] for key in image_keys]
        return values

    @staticmethod
    def _bypass_value(node: Mapping[str, Any], port: int) -> Any:
        inputs = _mapping(node.get("inputs"))
        if _type(node) in STANDARD_LORA_TYPES:
            return inputs.get(
                "model" if port == 0 else "clip", _mapping(node.get("_links")).get(port)
            )
        outputs = _items(node.get("outputs"), MAX_GRAPH_NODES)
        output_type = _mapping(outputs[port]).get("type") if 0 <= port < len(outputs) else None
        declarations = _items(node.get("_input_declarations"), MAX_GRAPH_NODES)
        matching = [
            inputs.get(str(_mapping(item).get("name", "")), UNKNOWN)
            for item in declarations
            if output_type is not None
            and _mapping(item).get("type") == output_type
            and _reference(inputs.get(str(_mapping(item).get("name", "")))) is not None
        ]
        return matching[0] if len(matching) == 1 else None

    def walk(self, roots: list[Any]) -> set[str]:
        selected = set()
        visited = set()
        pending = [(value, 0) for value in roots]
        while pending:
            value, depth = pending.pop()
            ref = _reference(value)
            if ref is None or ref in visited or ref[0] not in self.nodes:
                continue
            if depth >= MAX_VALUE_DEPTH:
                self.warnings.add("连接链超过识别深度上限，记录可能不完整。")
                continue
            visited.add(ref)
            node_id, port = ref
            selected.add(node_id)
            pending.extend((item, depth + 1) for item in self.dependencies(node_id, port))
        return selected

    def lora_usage(
        self, root: str, *, roots: list[Any] | None = None, all_nodes: bool = False
    ) -> dict[str, dict[str, Any]]:
        """Track consumed ports and uncertain branches without executing nodes."""
        usage: dict[str, dict[str, Any]] = {}
        pending = [(value, 0, "") for value in (roots if roots is not None else [[root, 0]])]
        visited: set[tuple[str, int, bool]] = set()
        while pending:
            value, depth, reason = pending.pop()
            ref = _reference(value)
            if ref is None or ref[0] not in self.nodes:
                continue
            visit = (*ref, bool(reason))
            if visit in visited:
                continue
            visited.add(visit)
            self.usage_visit_count += 1
            if self.usage_visit_count > self.max_links:
                self.warnings.add("连接链超过识别上限，未确认的部分不计入已使用 LoRA。")
                break
            if depth >= MAX_VALUE_DEPTH:
                self.warnings.add("连接链超过识别上限，未确认的部分不计入已使用 LoRA。")
                continue
            node_id, port = ref
            node = self.nodes[node_id]
            if node.get("mode", 0) == MUTED_MODE:
                continue
            reason = reason or {0: "", MUTED_MODE: "", BYPASS_MODE: ""}.get(
                node.get("mode", 0), "节点模式无法确认"
            )
            if node.get("mode", 0) == 0 and (all_nodes or "lora" in _type(node)):
                if _lora_output_schema(node) and port not in {0, 1}:
                    continue  # Trigger words / loaded-resources metadata are not patches.
                entry = usage.setdefault(
                    node_id, {"confirmed": set(), "candidate": set(), "reason": ""}
                )
                entry["candidate" if reason else "confirmed"].add(port)
                if reason:
                    entry["reason"] = reason
            values, uncertainty = self._usage_dependencies(node_id, port)
            pending.extend((item, depth + 1, reason or uncertainty) for item in values)
        return usage

    def pipe_refs(
        self, value: Any, field: str, seen: tuple[tuple[str, int], ...] = ()
    ) -> tuple[list[Any], bool]:
        ref = _reference(value)
        if ref is None or ref[0] not in self.nodes:
            return [UNKNOWN], False
        if ref in seen or len(seen) >= MAX_VALUE_DEPTH:
            self.warnings.add("BasicPipe 连接无法完整解析，未合并不同组件。")
            return [UNKNOWN], False
        node = self.nodes[ref[0]]
        inputs = _mapping(node.get("inputs"))
        kind = _type(node)
        if node.get("mode", 0) == MUTED_MODE:
            return [], True
        if kind == "tobasicpipe" and node.get("mode", 0) == 0:
            return [inputs.get(field, UNKNOWN)], True
        if kind == "frombasicpipe_v2" and ref[1] == 0:
            values, certain = [inputs.get("basic_pipe", UNKNOWN)], True
        else:
            values = self.dependencies(*ref)
            certain = (
                "_outputs" in node
                or kind
                in {
                    "@boundary",
                    "comfyswitchnode",
                    "switch string [crystools]",
                    "any switch (rgthree)",
                }
                or node.get("mode", 0) == BYPASS_MODE
            )
        if not certain:
            return values, False
        parts = [self.pipe_refs(item, field, (*seen, ref)) for item in values]
        return [item for refs, _ in parts for item in refs], len(values) == 1 and all(
            flag for _, flag in parts
        )

    def stage_roots(self, node_id: str, field: str) -> tuple[list[Any], bool]:
        inputs = _mapping(self.nodes[node_id].get("inputs"))
        if "basic_pipe" in inputs:
            return self.pipe_refs(inputs["basic_pipe"], field)
        guider = _reference(inputs.get("guider"))
        if (
            guider
            and guider[0] in self.nodes
            and _type(self.nodes[guider[0]]) in {"cfgguider", "basicguider"}
        ):
            return [self.nodes[guider[0]]["inputs"].get(field, UNKNOWN)], True
        return [inputs.get(field, UNKNOWN)], True

    def _pipe_usage(self, node_id: str, port: int) -> tuple[list[Any], str] | None:
        node = self.nodes[node_id]
        kind = _type(node)
        inputs = _mapping(node.get("inputs"))
        if kind in {"impactksamplerbasicpipe", "impactksampleradvancedbasicpipe"}:
            if port == 0:
                return [inputs.get("basic_pipe", UNKNOWN)], ""
            if port == BASIC_PIPE_SAMPLER_VAE_PORT:
                values, certain = self.pipe_refs(inputs.get("basic_pipe", UNKNOWN), "vae")
                return values, "" if certain else "BasicPipe VAE 来源无法确认"
        if kind in {"frombasicpipe", "frombasicpipe_v2"}:
            index = port - (1 if kind == "frombasicpipe_v2" else 0)
            if 0 <= index < len(PIPE_FIELDS):
                values, certain = self.pipe_refs(
                    inputs.get("basic_pipe", UNKNOWN), PIPE_FIELDS[index]
                )
                return values, "" if certain else "BasicPipe 组件来源无法确认"
        if kind in SAMPLER_TYPES and "basic_pipe" in inputs:
            parts = [
                self.stage_roots(node_id, field) for field in ("model", "positive", "negative")
            ]
            values = [value for refs, _ in parts for value in refs]
            values.extend(
                inputs[key] for key in ("latent_image", "image", "samples") if key in inputs
            )
            return values, "" if all(flag for _, flag in parts) else "BasicPipe 组件来源无法确认"
        if kind == "impactwildcardencode" and port in {0, 1, 2}:
            return [inputs.get("model" if port == 0 else "clip", UNKNOWN)], ""
        return None

    def _usage_dependencies(self, node_id: str, port: int) -> tuple[list[Any], str]:
        node = self.nodes[node_id]
        kind = _type(node)
        inputs = _mapping(node.get("inputs"))
        if (
            node.get("mode", 0) in {MUTED_MODE, BYPASS_MODE}
            or "_outputs" in node
            or kind == "@boundary"
        ):
            return self.dependencies(node_id, port), ""
        if _lora_output_schema(node):
            return [inputs.get("model" if port == 0 else "clip", UNKNOWN)], ""
        piped = self._pipe_usage(node_id, port)
        if piped is not None:
            return piped
        if kind in {"comfyswitchnode", "switch string [crystools]"}:
            flag = self.resolve(inputs.get("switch", inputs.get("boolean", UNKNOWN)))
            return self.dependencies(node_id, port), "" if isinstance(
                flag, bool
            ) else "条件分支无法确认"
        if kind == "any switch (rgthree)":
            values = self._switch_values(node) or []
            return values, "Any Switch 的运行时选择无法确认" if len(values) > 1 else ""
        values = self.dependencies(node_id, port)
        known = kind in SAMPLER_TYPES or kind in {
            "vaedecode",
            "vaedecodetiled",
            "vaeencode",
            "vaeencodetiled",
            "tobasicpipe",
            "frombasicpipe",
            "cliptextencode",
            "pclazytextencode",
            "textencodeqwenimage21",
            "seedvr2videoupscaler",
            "seedvr2loadditmodel",
            "seedvr2loadvaemodel",
            "cfgguider",
            "randomnoise",
            "basicscheduler",
            "ksamplerselect",
            "layerutility: purgevram v2",
        }
        reason = "自定义节点的输出依赖无法确认" if not known and not _is_output(node) else ""
        return values, reason

    def resolve(self, value: Any, seen: tuple[tuple[str, int], ...] = ()) -> Any:
        ref = _reference(value)
        if ref is None:
            return value
        if ref[0] not in self.nodes or ref in seen or len(seen) >= MAX_VALUE_DEPTH:
            return UNKNOWN
        return self._resolve_node(ref, (*seen, ref))

    def _resolve_node(self, ref: tuple[str, int], path: tuple[tuple[str, int], ...]) -> Any:
        node = self.nodes[ref[0]]
        if node.get("mode", 0) == MUTED_MODE:
            return None
        inputs = _mapping(node.get("inputs"))
        kind = _type(node)
        if "_outputs" in node and node.get("mode", 0) != BYPASS_MODE:
            value = node["_outputs"].get(ref[1], UNKNOWN)
        elif kind == "@boundary":
            value = inputs.get("value", UNKNOWN)
        elif node.get("mode", 0) == BYPASS_MODE:
            value = self._bypass_value(node, ref[1])
        elif kind in CONSTANT_FIELDS:
            value = inputs.get(CONSTANT_FIELDS[kind], UNKNOWN)
        elif ref[1] in OUTPUT_FIELDS.get(kind, {}):
            value = inputs.get(OUTPUT_FIELDS[kind][ref[1]], UNKNOWN)
        else:
            return self._resolve_switch_or_text(node, path)
        return self.resolve(value, path)

    def _resolve_switch_or_text(
        self, node: Mapping[str, Any], path: tuple[tuple[str, int], ...]
    ) -> Any:
        inputs = _mapping(node.get("inputs"))
        kind = _type(node)
        if kind in {"comfyswitchnode", "switch string [crystools]"}:
            flag = self.resolve(inputs.get("switch", inputs.get("boolean", UNKNOWN)), path)
            if isinstance(flag, bool):
                return self.resolve(inputs.get("on_true" if flag else "on_false", UNKNOWN), path)
            return UNKNOWN
        if kind == "any switch (rgthree)":
            for key, item in inputs.items():
                if key.startswith("any_"):
                    resolved = self.resolve(item, path)
                    if resolved is not None:
                        return resolved
            return None
        return self._resolve_text(node, path)

    def _resolve_text(self, node: Mapping[str, Any], path: tuple[tuple[str, int], ...]) -> Any:
        kind = _type(node)
        inputs = _mapping(node.get("inputs"))
        if kind in {"reroute", "any to string (image saver)", "showtext|pysssss"}:
            values = [value for value in inputs.values() if _reference(value) is not None]
            if len(values) == 1:
                resolved = self.resolve(values[0], path)
                if kind == "any to string (image saver)" and isinstance(
                    resolved, (int, float, str)
                ):
                    resolved = str(resolved)
                return resolved
        if kind in {"impactwildcardencode", "impactwildcardprocessor"}:
            self.warnings.add("通配词文本为保存时的 populated_text，不能证明本次运行展开结果。")
            return inputs.get("populated_text", UNKNOWN)
        if kind in {"stringconcatenate", "stringfunction|pysssss"}:
            return self._combine_text(inputs, kind, path)
        if kind == "stringformat":
            return self._format_text(inputs, path)
        if kind == "triggerword toggle (loramanager)":
            return self._trigger_text(node)
        return self._resolve_prefix_or_unknown(inputs, kind, path)

    def _combine_text(
        self, inputs: Mapping[str, Any], kind: str, path: tuple[tuple[str, int], ...]
    ) -> Any:
        if kind == "stringconcatenate":
            a = self.resolve(inputs.get("string_a", ""), path)
            b = self.resolve(inputs.get("string_b", ""), path)
            delimiter = self.resolve(inputs.get("delimiter", ""), path)
            if all(isinstance(item, str) for item in (a, b, delimiter)):
                return (a + delimiter + b)[:MAX_TEXT_LENGTH]
        if kind == "stringfunction|pysssss" and inputs.get("action") == "append":
            values = [
                self.resolve(inputs.get(key, ""), path) for key in ("text_a", "text_b", "text_c")
            ]
            if all(isinstance(item, str) for item in values):
                tidy = inputs.get("tidy_tags") == "yes"
                text = (", " if tidy else "").join(item for item in values if item)
                if tidy:
                    text = re.sub(r"\s+", " ", text)
                    text = re.sub(r"\s+,", ",", text)
                    text = re.sub(r",+", ",", text).strip(" ,")
                return text[:MAX_TEXT_LENGTH]
        return UNKNOWN

    def _format_text(self, inputs: Mapping[str, Any], path: tuple[tuple[str, int], ...]) -> Any:
        template = inputs.get("f_string")
        if not isinstance(template, str) or len(template) > MAX_TEXT_LENGTH:
            return UNKNOWN
        tokens = list(re.finditer(r"\{([a-zA-Z][a-zA-Z0-9_]*)\}", template))
        remainder = re.sub(r"\{([a-zA-Z][a-zA-Z0-9_]*)\}", "", template)
        if "{" in remainder or "}" in remainder:
            return UNKNOWN
        result, cursor = [], 0
        for token in tokens:
            value = self.resolve(inputs.get(f"values.{token[1]}", UNKNOWN), path)
            if not isinstance(value, (str, int, float, bool)):
                return UNKNOWN
            result.extend((template[cursor : token.start()], str(value)))
            cursor = token.end()
        result.append(template[cursor:])
        return "".join(result)[:MAX_TEXT_LENGTH]

    def _trigger_text(self, node: Mapping[str, Any]) -> Any:
        widgets = _items(node.get("widgets_values"), 100)
        rows = (
            widgets[TRIGGER_ROWS_WIDGET_INDEX]
            if len(widgets) > TRIGGER_ROWS_WIDGET_INDEX
            else UNKNOWN
        )
        if not isinstance(rows, list):
            return UNKNOWN
        values = []
        for row in rows[:100]:
            if not isinstance(row, Mapping) or row.get("active") is not True:
                continue
            if row.get("strength") is not None or not isinstance(row.get("text"), str):
                return UNKNOWN
            values.append(row["text"])
        self.warnings.add("触发词切换记录来自保存的 widget 状态，仍需与运行输出核对。")
        return ", ".join(values)[:MAX_TEXT_LENGTH]

    def _resolve_prefix_or_unknown(
        self, inputs: Mapping[str, Any], kind: str, path: tuple[tuple[str, int], ...]
    ) -> Any:
        if kind == "promptselector" and inputs.get("selected_prompts") == "":
            return self.resolve(inputs.get("prefix_prompt", ""), path)
        self.warnings.add("部分自定义节点输出无法静态解析；原始工作流保留，未执行表达式或扩展。")
        return UNKNOWN


def _number(value: Any) -> int | float | None:
    if (
        isinstance(value, str)
        and len(value) <= MAX_NUMERIC_TEXT_LENGTH
        and re.fullmatch(r"[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?", value.strip())
    ):
        value = float(value)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        finite = math.isfinite(value)
    except OverflowError:
        return None
    return value if finite else None


def _lora_output_schema(node: Mapping[str, Any]) -> bool:
    kind = _type(node)
    return (
        kind in STANDARD_LORA_TYPES
        or kind
        in {
            "lora loader (loramanager)",
            "loramanager",
        }
        or "power lora loader" in kind
        or "powerloraloader" in kind
    )
