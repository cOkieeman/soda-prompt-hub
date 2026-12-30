"""Image encoding, response validation and caption constraints for model requests."""

from __future__ import annotations

import base64
import json
from collections.abc import Mapping
from io import BytesIO
from typing import TYPE_CHECKING, Any

from PIL import Image, ImageOps

if TYPE_CHECKING:
    from pathlib import Path

    from prompt_hub.dataset_curation_support import (
        CaptionMode,
    )


class LocalModelError(RuntimeError):
    pass


def _reject_truncated_response(response: object) -> None:
    if not isinstance(response, Mapping):
        return
    records = [response, response.get("stats", {})]
    for key in ("choices", "output"):
        values = response.get(key, [])
        if isinstance(values, list):
            records.extend(values[:8])
    truncated = {"length", "max_tokens", "max_output_tokens", "maxpredictedtokensreached"}
    for record in records:
        if isinstance(record, Mapping) and any(
            str(record.get(key, "")).casefold() in truncated
            for key in ("finish_reason", "stop_reason")
        ):
            message = "模型输出被截断，本次未保存，请缩短内容或更换模型后重试"
            raise LocalModelError(message)


def _image_data_url(path: Path) -> str:
    try:
        with Image.open(path) as opened:
            image = ImageOps.exif_transpose(opened).convert("RGB")
            image.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
            output = BytesIO()
            image.save(output, "JPEG", quality=88, optimize=True)
    except OSError as error:
        message = "无法为本地视觉模型读取结果图"
        raise LocalModelError(message) from error
    encoded = base64.b64encode(output.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{encoded}"


def _no_json_message(content: str) -> str:
    """模型回了散文而不是 JSON 时。把它说了什么带出来。

    只写「没有返回可识别的 JSON」的话。最常见的原因会被藏起来
    模型拒绝描述这张图。那不是技术故障。换一个愿意描述的模型就好。
    但看不到原文的人会一直去调提示词。
    """
    snippet = " ".join(content.split())[:160]
    if not snippet:
        return "视觉模型没有返回任何内容"
    return f"视觉模型没有返回可识别的草稿 JSON。它回了这段文字：{snippet}"


def _extract_json_object(content: str) -> dict[str, Any]:
    stripped = content.strip()
    if stripped.startswith("```"):
        stripped = stripped.removeprefix("```json").removeprefix("```")
        stripped = stripped.removesuffix("```").strip()
    start = stripped.find("{")
    end = stripped.rfind("}")
    if start < 0 or end <= start:
        message = "No JSON object"
        raise json.JSONDecodeError(message, stripped, 0)
    result = json.loads(stripped[start : end + 1])
    if not isinstance(result, dict):
        message = "Expected JSON object"
        raise json.JSONDecodeError(message, stripped, 0)
    return result


def _clean_query_values(values: list[Any]) -> list[str]:
    seen: set[str] = set()
    result = []
    for value in values:
        clean = " ".join(str(value).strip().split())[:80]
        key = clean.casefold()
        if clean and key not in seen:
            seen.add(key)
            result.append(clean)
    return result[:4]


def _clean_text_list(value: object) -> list[str]:
    values = value if isinstance(value, list) else [value]
    return [str(item).strip() for item in values if str(item).strip()][:8]


def _clean_anima_tags(value: object) -> list[str]:
    values = value if isinstance(value, list) else str(value).replace("\n", ",").split(",")
    tags: list[str] = []
    seen: set[str] = set()
    for raw in values:
        tag = "_".join(str(raw).strip().replace(" ", "_").split())[:120]
        key = tag.casefold()
        if tag and tag.isascii() and key not in seen:
            seen.add(key)
            tags.append(tag)
    return tags[:120]


def _mode_instruction(mode: CaptionMode, profile_id: str) -> str:
    if mode == "general":
        return "Describe all visible caption-worthy details."
    if mode == "portrait":
        return (
            "Do not describe facial features; cover body, pose, scene, light, "
            "composition, and outfit."
        )
    if mode == "outfit":
        return (
            "Do not describe clothing or outfit details; cover subject, scene, light, "
            "composition, and action."
        )
    if profile_id == "anima":
        return (
            "Do not include style, color-grading, or lighting tags; cover subject, outfit, "
            "scene, composition, and action."
        )
    return (
        "Do not describe visual style, color grading, or lighting; cover subject, outfit, "
        "scene, composition, and action."
    )


def _option_instruction(options: dict[str, bool]) -> str:
    enabled = [key.replace("_", " ") for key, value in options.items() if value]
    if not enabled:
        return "All advanced switches are off."
    return "Advanced switches enabled: " + ", ".join(enabled) + "."


def _media_instruction(*, media_tags: bool, profile_id: str) -> str:
    if not media_tags:
        return "Do not describe or include the image medium, rendering medium, or medium tags."
    # Training captions keep the medium separate from the trigger word so later style prompts
    # can override it instead of inheriting a fixed photographic property.
    if profile_id == "anima":
        return (
            "Identify the visible medium and include only matching medium tags, such as photo, "
            "anime_coloring, illustration, or 3d_render. Never assume a photographic medium."
        )
    return (
        "Describe the visible image medium accurately when it is useful, such as photography, "
        "anime illustration, digital painting, or 3D rendering. Never assume photography."
    )


def _trigger_instruction(mode: CaptionMode, trigger: str, *, profile_id: str) -> str:
    if mode == "general" or not trigger:
        return "No trigger word should be inserted."
    if profile_id == "anima":
        return f"Prefix the trigger tag {trigger} before other tags while keeping count tags."
    return f"Use {trigger} as the subject name instead of a generic subject phrase."
