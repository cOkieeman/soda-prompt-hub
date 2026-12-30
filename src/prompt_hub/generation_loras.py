"""Extract LoRA records and distinguish connected and inactive adapters."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from prompt_hub.generation_graph import (
    _items,
    _lora_output_schema,
    _mapping,
    _number,
    _SavedGraph,
    _type,
)
from prompt_hub.generation_schemas import MAX_COLLECTION_DEPTH, STANDARD_LORA_TYPES, UNKNOWN


def _lora_record(value: Mapping[str, Any]) -> dict[str, Any] | None:
    name = next(
        (value[key] for key in ("lora_name", "name", "lora") if isinstance(value.get(key), str)), ""
    )
    enabled = next((value[key] for key in ("enabled", "on", "active") if key in value), True)
    if not name.strip() or enabled is not True:
        return None
    model = next(
        (
            _number(value[key])
            for key in ("strength_model", "model_strength", "strength")
            if key in value
        ),
        None,
    )
    clip = next(
        (
            _number(value[key])
            for key in ("strength_clip", "clip_strength", "clipStrength", "strengthTwo")
            if key in value
        ),
        None,
    )
    if model == 0 and clip == 0:
        return None
    return {"name": name[:1000], "strength_model": model, "strength_clip": clip}


def _collection_records(value: Any, depth: int = 0) -> list[dict[str, Any]]:
    if depth >= MAX_COLLECTION_DEPTH:
        return []
    if isinstance(value, Mapping):
        record = _lora_record(value)
        if record:
            explicit = next(
                (value[key] for key in ("enabled", "on", "active") if key in value), None
            )
            return [{**record, "_activation_confirmed": explicit is True}]
        keys = [
            key
            for key in value
            if key in {"loras", "lora_stack", "lora_list", "__value__"}
            or str(key).startswith("lora_")
        ]
        return [item for key in keys[:100] for item in _collection_records(value[key], depth + 1)]
    return [item for child in _items(value, 100) for item in _collection_records(child, depth + 1)]


def _manager_records(value: Any, depth: int = 0) -> list[dict[str, Any]]:
    if depth >= MAX_COLLECTION_DEPTH:
        return []
    if isinstance(value, Mapping):
        if isinstance(value.get("name"), str):
            if value.get("active", False) is not True:
                return []
            strength = value.get("strength")
            record = _lora_record(
                {
                    "name": value["name"],
                    "strength_model": strength,
                    "strength_clip": value.get("clipStrength", strength),
                }
            )
            return [record] if record else []
        return [
            item
            for key in ("loras", "__value__")
            if key in value
            for item in _manager_records(value[key], depth + 1)
        ]
    return [item for child in _items(value, 100) for item in _manager_records(child, depth + 1)]


def _node_loras(node: Mapping[str, Any], graph: _SavedGraph) -> list[dict[str, Any]]:
    inputs = _mapping(node.get("inputs"))
    kind = _type(node)
    if kind in STANDARD_LORA_TYPES:
        values = {
            key: graph.resolve(inputs.get(key, UNKNOWN))
            for key in ("lora_name", "strength_model", "strength_clip")
        }
        if kind == "loraloadermodelonly":
            values["strength_clip"] = 0
        record = _lora_record(values)
        return [record] if record else []
    if kind in {"lora loader (loramanager)", "lora stacker (loramanager)"}:
        collection = node.get("widgets_values", []) if graph.gui else inputs
        return _manager_records(collection)
    if "power lora loader" in kind or "powerloraloader" in kind:
        result = []
        collection = node.get("widgets_values", []) if graph.gui else inputs
        entries = (
            list(collection.values())
            if isinstance(collection, Mapping)
            else _items(collection, 100)
        )
        clip_present = "clip" in inputs and graph.resolve(inputs["clip"]) is not None
        for value in entries[:100]:
            if not isinstance(value, Mapping) or "lora" not in value or value.get("on") is not True:
                continue
            values = dict(value)
            strength_two = value.get("strengthTwo")
            values["strength_clip"] = (
                (value.get("strength") if strength_two is None else strength_two)
                if clip_present
                else 0
            )
            record = _lora_record(values)
            if record:
                result.append(record)
        return result
    collection = node.get("widgets_values", []) if graph.gui else inputs
    return _collection_records(collection)


def _record_usage(record: Mapping[str, Any], ports: set[int]) -> tuple[bool, bool]:
    weights = [
        record.get("strength_model" if port == 0 else "strength_clip")
        for port in ports
        if port in {0, 1}
    ]
    return any(value is not None and value != 0 for value in weights), any(
        value is None for value in weights
    )


def _known_lora_schema(node: Mapping[str, Any]) -> bool:
    kind = _type(node)
    if (
        kind in STANDARD_LORA_TYPES
        or "loramanager" in kind
        or "power lora loader" in kind
        or "powerloraloader" in kind
    ):
        return True
    values = [node.get("inputs", {}), node.get("widgets_values", {})]
    for value in values:
        children = value if isinstance(value, list) else [value]
        if any(
            isinstance(item, Mapping)
            and any(key in item for key in ("lora_name", "loras", "lora_stack", "lora_list"))
            for item in children
        ):
            return True
    return False


def _classify_lora_record(
    node_id: str,
    node: Mapping[str, Any],
    record: Mapping[str, Any],
    entries: list[dict[str, Any]],
    root_count: int,
) -> tuple[str, dict[str, Any]] | None:
    item = {key: value for key, value in record.items() if not key.startswith("_")}
    item.update(node_id=node_id, node_type=str(node["class_type"]))
    enabled = record.get("_activation_confirmed", True)
    confirmed = (
        bool(root_count)
        and _lora_output_schema(node)
        and enabled
        and all(_record_usage(record, entry.get("confirmed", set()))[0] for entry in entries)
    )
    if confirmed:
        return "loras", item
    consumed = set().union(
        *(entry.get("confirmed", set()) | entry.get("candidate", set()) for entry in entries)
    )
    effect, unknown = _record_usage(record, consumed)
    if root_count and _lora_output_schema(node) and not effect and not unknown:
        return None
    if not root_count:
        reason = "没有可确认的图像输出连接"
    elif not _lora_output_schema(node) or not enabled:
        reason = "LoRA 节点或启用状态无法确认"
    elif root_count > 1 and not all(entries):
        reason = "多个图像输出，无法确认此 PNG 对应哪一条分支"
    elif unknown and not effect:
        reason = "所用输出端口的权重未记录或无效"
    else:
        reason = next(
            (entry.get("reason") for entry in entries if entry.get("reason")),
            "输出参与情况无法确认",
        )
    return "candidate_loras", {**item, "reason": reason}


def _append_lora_records(
    node_id: str,
    node: Mapping[str, Any],
    graph: _SavedGraph,
    result: dict[str, Any],
    usages: list[dict[str, dict[str, Any]]],
) -> None:
    node_type = str(node["class_type"])
    records = _node_loras(node, graph)
    for record in records:
        classified = _classify_lora_record(
            node_id, node, record, [usage.get(node_id, {}) for usage in usages], len(usages)
        )
        if classified:
            field, item = classified
            result[field].append(item)
    if not records and not _known_lora_schema(node):
        result["unknown_lora_nodes"].append({"node_id": node_id, "node_type": node_type})
