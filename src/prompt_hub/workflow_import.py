"""Convert saved ComfyUI graphs locally, without loading extensions or queuing a prompt."""

from __future__ import annotations

import json
from graphlib import CycleError, TopologicalSorter
from pathlib import PurePosixPath
from typing import Any

from prompt_hub.generation_evidence import (
    BYPASS_MODE,
    MAX_GRAPH_LINKS,
    MAX_GRAPH_NODES,
    MAX_SUBGRAPH_DEPTH,
    MUTED_MODE,
    WIDGET_SCHEMAS,
)

type Node = dict[str, Any]
type Port = tuple[str, int]
_NOTES = {"Note", "MarkdownNote"}
_VIRTUAL = {"SetNode", "GetNode", "Reroute", "PrimitiveNode"}
_SEED_MODES = {"fixed", "randomize", "increment", "decrement"}
_MANAGER_FIELDS = ("text", "loras")
_OUTPUT_PARTS = 2  # Model folder plus filename stem.
_MODEL_FOLDERS = {"anima": "Anima", "moss": "MOSS", "krea2": "Krea2", "h3": "MiniMaxH3Image"}
_LEGACY_WIDGETS = {
    "saveimage": ("filename_prefix",),
    "loadimage": ("image", None),
    "loadimagemask": ("image", "channel", None),
    "emptyflux2latentimage": ("width", "height", "batch_size"),
    "emptyimage": ("width", "height", "batch_size", "color"),
    "emptyanimalatentimage": ("width", "height", "batch_size"),
    "modelsamplingauraflow": ("shift", "sampling"),
    "primitivestring": ("value",),
    "primitivefloat": ("value",),
    "clipsetlastlayer": ("stop_at_clip_layer",),
    "dualcliploader": ("clip_name1", "clip_name2", "type", "device"),
}


class WorkflowImportError(ValueError):
    """An ambiguous mapping should be reported before a profile is saved."""


def _invalid(node: Node, reason: str) -> WorkflowImportError:
    kind = str(node.get("type", ""))[:90]
    return WorkflowImportError(
        f"节点 {node.get('id')} ({kind}) {reason}。请检查原工作流，或从 ComfyUI 导出 API 格式。"
    )


def _widget_names(node: Node, values: list[Any]) -> list[str | None]:
    """Linked widgets still occupy positions in widgets_values, until links override them."""
    names: list[str | None] = [
        item["name"] for item in node.get("inputs", []) if item.get("widget")
    ]
    kind = node["type"].casefold()
    if not names:
        schema = _LEGACY_WIDGETS.get(kind) or WIDGET_SCHEMAS.get(kind, ())
        names = list(schema[: len(values)])
        if kind in {"ksampler", "ksampleradvanced", "randomnoise", "primitiveint"}:
            names = [key for key in schema if key]
    if len(values) == len(names) + 1:
        for i, name in enumerate(names):
            if name in {"seed", "noise_seed", "value"} and str(values[i + 1]) in _SEED_MODES:
                names.insert(i + 1, None)
                break
        if kind == "stringfunction|pysssss":
            names.append(None)  # Preview of the last result.
    if len(values) != len(names):
        raise _invalid(node, "的控件顺序无法确定")
    return names


def _manager_widgets(node: Node, values: list[Any]) -> Node:
    if node["type"] == "TriggerWord Toggle (LoraManager)":
        keys = [
            "group_mode",
            "default_active",
            "allow_strength_adjustment",
            "toggle_trigger_words",
            "orinalMessage",
            "trigger_groups",
        ]
        if len(values) not in {5, 6} or not isinstance(values[3], list):
            raise _invalid(node, "的触发词状态不完整")
        result = dict(zip(keys, values, strict=False))
        result.setdefault("trigger_groups", "")
        result["toggle_trigger_words"] = {
            "__value__": [
                {k: v for k, v in row.items() if k != "highlighted"}
                if isinstance(row, dict)
                else row
                for row in values[3]
            ]
        }
        return result
    result = {}
    if values and isinstance(values[0], dict) and "textWidgetName" in values[0]:
        result["__lm_autocomplete_meta_text"] = values[0]
        values = values[1:]
    if (
        len(values) != len(_MANAGER_FIELDS)
        or not isinstance(values[0], str)
        or not isinstance(values[1], list)
    ):
        raise _invalid(node, "的 LoRA 参数不完整")
    result.update(text=values[0], loras={"__value__": values[1]})
    return result


def _widgets(node: Node) -> Node:
    kind = node["type"]
    values = node.get("widgets_values", [])
    if isinstance(values, dict):
        return dict(values)
    if not isinstance(values, list):
        raise _invalid(node, "的控件数据无效")
    if kind == "ResolutionPreset":
        state = node.get("properties", {}).get("resolutionPresetState", {})
        if not all(type(state.get(key)) is int and state[key] > 0 for key in ("width", "height")):
            raise _invalid(node, "缺少有效的画布尺寸")
        size = {"version": 1, "width": state["width"], "height": state["height"]}
        return {"resolution_json": json.dumps(size, separators=(",", ":"))}
    if kind in {
        "Lora Loader (LoraManager)",
        "Lora Stacker (LoraManager)",
        "TriggerWord Toggle (LoraManager)",
    }:
        return _manager_widgets(node, values)
    if kind == "Image Comparer (rgthree)" or not values:
        # Saved comparison thumbnails belong to an earlier run.
        return {}
    return {
        key: {"__value__": value} if isinstance(value, list) else value
        for key, value in zip(_widget_names(node, values), values, strict=True)
        if key
    }


def _port(node_id: object, slot: object) -> Port:
    if type(slot) is not int or slot < 0:
        msg = "工作流连线的端口编号无效"
        raise WorkflowImportError(msg)
    return str(node_id), slot


def _incoming(graph: Node) -> dict[Port, tuple[str, Port]]:
    result: dict[Port, tuple[str, Port]] = {}
    for link in graph.get("links", []):
        if isinstance(link, dict):
            key = link["id"]
            origin, output = link["origin_id"], link["origin_slot"]
            target, slot = link["target_id"], link["target_slot"]
        else:
            key, origin, output, target, slot = link[:5]
        destination = _port(target, slot)
        if destination in result:
            msg = f"节点 {target} 的输入 {slot} 有重复连线"
            raise WorkflowImportError(msg)
        result[destination] = (str(key), _port(origin, output))
    return result


def _identifier(node: Node) -> str:
    raw = node["id"]
    if type(raw) not in (str, int) or not str(raw) or ":" in str(raw) or str(raw) in {"-10", "-20"}:
        raise _invalid(node, "的编号无效")
    return str(raw)


def _variable(node: Node) -> str:
    values = node.get("widgets_values")
    if (
        not isinstance(values, list)
        or not values
        or not isinstance(values[0], str)
        or not values[0]
    ):
        raise _invalid(node, "缺少变量名")
    return values[0]


def _index_nodes(graph: Node, prefix: str) -> tuple[dict[str, Node], dict[str, str]]:
    local: dict[str, Node] = {}
    setters: dict[str, str] = {}
    for node in graph["nodes"]:
        key = _identifier(node)
        if key in local:
            raise _invalid(node, "的编号重复")
        local[key] = node
        if node["type"] == "SetNode" and node.get("mode", 0) == 0:
            name = _variable(node)
            if name in setters:
                raise _invalid(node, "的变量名重复")
            setters[name] = prefix + key
    return local, setters


class _Converter:
    def __init__(self, workflow: Node) -> None:
        self.definitions: dict[str, Node] = {}
        for sub in workflow.get("definitions", {}).get("subgraphs", []):
            if sub["id"] in self.definitions:
                raise _invalid(sub, "的子图定义重复")
            self.definitions[sub["id"]] = sub
        self.nodes: dict[str, Node] = {}
        self.aliases: dict[Port, Any] = {}
        self.node_count = 0
        self.link_count = 0

    def _expand(
        self, graph: Node, prefix: str, boundary: dict[int, Any], ancestors: tuple[str, ...]
    ) -> None:
        self.node_count += len(graph["nodes"])
        self.link_count += len(graph.get("links", []))
        if self.node_count > MAX_GRAPH_NODES or self.link_count > MAX_GRAPH_LINKS:
            msg = "展开后的工作流节点或连线过多"
            raise WorkflowImportError(msg)
        local, setters = _index_nodes(graph, prefix)
        linked = self._connections(graph, prefix, boundary, local)
        for key, node in local.items():
            if node.get("mode") == MUTED_MODE or node["type"] in _NOTES:
                continue
            self._add(prefix + key, node, linked.get(key, {}), setters, ancestors)

    def _connections(
        self, graph: Node, prefix: str, boundary: dict[int, Any], local: dict[str, Node]
    ) -> dict[str, dict[int, Any]]:
        incoming = _incoming(graph)
        start = str(graph.get("inputNode", {}).get("id", -10))
        end = str(graph.get("outputNode", {}).get("id", -20))
        linked: dict[str, dict[int, Any]] = {}
        for (target, slot), (link_id, (source, port)) in incoming.items():
            if source == start and prefix and port in boundary:
                value = boundary[port]
            elif source in local:
                outputs = local[source].get("outputs")
                if outputs is not None and port >= len(outputs):
                    raise _invalid(local[source], f"没有输出端口 {port}")
                value = (prefix + source, port)
            else:
                msg = f"连线 {link_id} 找不到来源节点或子图输入 {source}"
                raise WorkflowImportError(msg)
            if target == end and prefix:
                self.aliases[(prefix[:-1], slot)] = value
            else:
                if target not in local or slot >= len(local[target].get("inputs", [])):
                    msg = f"连线 {link_id} 找不到目标节点或端口 {target}"
                    raise WorkflowImportError(msg)
                linked.setdefault(target, {})[slot] = value

        for key, node in local.items():
            for slot, entry in enumerate(node.get("inputs", [])):
                link = entry.get("link")
                if link is not None and str(link) != incoming.get((key, slot), (None,))[0]:
                    raise _invalid(node, f"的输入连线 {link} 丢失或不匹配")
        return linked

    def _redirect(
        self, key: str, node: Node, linked: dict[int, Any], setters: dict[str, str]
    ) -> None:
        if node.get("mode") == BYPASS_MODE:
            for index, output in enumerate(node.get("outputs", [])):
                matches = [i for i in linked if node["inputs"][i]["type"] == output["type"]]
                if index in matches:
                    self.aliases[key, index] = linked[index]
                elif len(matches) == 1:
                    self.aliases[key, index] = linked[matches[0]]
        elif node["type"] == "GetNode":
            name = _variable(node)
            if name not in setters:
                raise _invalid(node, "找不到对应的 SetNode")
            self.aliases[key, 0] = (setters[name], 0)
        elif node["type"] == "PrimitiveNode":
            self.aliases[key, 0] = node["widgets_values"][0]
        elif 0 in linked:
            self.aliases[key, 0] = linked[0]

    def _add(
        self,
        key: str,
        node: Node,
        linked: dict[int, Any],
        setters: dict[str, str],
        ancestors: tuple[str, ...],
    ) -> None:
        kind = node["type"]
        inputs = node.get("inputs", [])
        if node.get("mode") == BYPASS_MODE or kind in _VIRTUAL:
            self._redirect(key, node, linked, setters)
            return
        if node.get("mode", 0) != 0:
            raise _invalid(node, "的运行模式不受支持")
        values = _widgets(node)
        if kind in self.definitions:
            if kind in ancestors or len(ancestors) >= MAX_SUBGRAPH_DEPTH:
                raise _invalid(node, "的子图循环引用或嵌套过深")
            boundary = {
                i: values[item["name"]] for i, item in enumerate(inputs) if item["name"] in values
            }
            boundary.update(linked)
            self._expand(self.definitions[kind], key + ":", boundary, (*ancestors, kind))
            return
        for slot, data in linked.items():
            name = inputs[slot]["name"]
            # Some saved subgraph proxies carry a toggle in a notification text slot.
            if (
                kind == "SimpleNotify"
                and name == "message"
                and isinstance(data, bool)
                and isinstance(values.get(name), str)
            ):
                continue
            values[name] = data
        if kind == "GetImageSize+" and [o.get("name") for o in node.get("outputs", [])] == [
            "width",
            "height",
            "count",
        ]:
            kind = "GetImageSize"
        props = node.get("properties") or {}
        metadata = {k: props[k] for k in ("cnr_id", "ver") if k in props and kind == node["type"]}
        self.nodes[key] = {
            "inputs": values,
            "class_type": kind,
            "_meta": {"title": node.get("title") or kind, **metadata},
        }

    def _resolve(self, port: Port) -> object:
        seen = set()
        while port in self.aliases:
            if port in seen:
                msg = f"节点 {port[0]} 的转接连线形成循环"
                raise WorkflowImportError(msg)
            seen.add(port)
            value = self.aliases[port]
            if not isinstance(value, tuple):
                return value
            port = value
        if port[0] not in self.nodes:
            msg = f"节点 {port[0]} 的输出无法解析，请检查禁用节点、旁路和子图连线。"
            raise WorkflowImportError(msg)
        return [port[0], port[1]]

    def convert(self, workflow: Node) -> dict[str, Node]:
        self._expand(workflow, "", {}, ())
        if not self.nodes:
            msg = "画布中没有可执行节点，请检查工作流或导出 API Format。"
            raise WorkflowImportError(msg)
        order: TopologicalSorter[str] = TopologicalSorter()
        for key, node in self.nodes.items():
            order.add(key)
            for name, value in node["inputs"].items():
                if isinstance(value, tuple):
                    resolved = self._resolve(value)
                    node["inputs"][name] = resolved
                    if isinstance(resolved, list):
                        order.add(key, resolved[0])
        order.prepare()
        return self.nodes


def _flatten_output_folders(nodes: dict[str, Node], family: str) -> None:
    """Keep filename stems, without creating per-batch directories at generation time."""
    for node in nodes.values():
        inputs = node["inputs"]
        prefix = inputs.get("filename_prefix")
        if not isinstance(prefix, str) or "save" not in node["class_type"].casefold():
            continue
        path = PurePosixPath(prefix.replace("\\", "/"))
        if not path.name or path.name == "..":
            msg = "存图节点缺少有效的文件名前缀"
            raise WorkflowImportError(msg)
        if len(path.parts) < _OUTPUT_PARTS or family not in _MODEL_FOLDERS:
            continue
        if (
            len(path.parts) > _OUTPUT_PARTS
            or path.is_absolute()
            or path.parts[0] == ".."
            or "%" in path.parts[0]
            or ":" in path.parts[0]
        ):
            folder = _MODEL_FOLDERS.get(path.parts[0].casefold(), _MODEL_FOLDERS[family])
            inputs["filename_prefix"] = f"{folder}/{path.name}"


def convert_ui_workflow(workflow: Node, model_family: str) -> dict[str, Node]:
    try:
        nodes = _Converter(workflow).convert(workflow)
    except CycleError as exc:
        msg = "工作流节点之间存在循环连线"
        raise WorkflowImportError(msg) from exc
    except (AttributeError, KeyError, TypeError, IndexError, ValueError) as exc:
        if isinstance(exc, WorkflowImportError):
            raise
        msg = "工作流的节点、控件或连线不完整。请检查原文件，或从 ComfyUI 导出 API 格式。"
        raise WorkflowImportError(msg) from exc
    _flatten_output_folders(nodes, model_family)
    return nodes
