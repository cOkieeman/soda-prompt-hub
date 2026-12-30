"""Apply source safety filters and construct local preview URLs."""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import quote

from prompt_hub.sourcing import allowed_safety_levels


def _visual_urls(result: dict[str, Any], safety_filter: str = "") -> list[dict[str, str | bool]]:
    metadata = result.get("metadata", {})
    refs = metadata.get("image_refs", [])
    if not isinstance(refs, list):
        return []
    source_id = str(result.get("source_id", ""))
    visuals: list[dict[str, str | bool]] = []
    for ref in refs[:3]:
        if not isinstance(ref, dict):
            continue
        path = ref.get("path")
        safety = str(ref.get("safety", result.get("safety", "sfw")))
        if not isinstance(path, str) or (safety_filter and safety != safety_filter):
            continue
        encoded_path = quote(path, safe="/")
        original_variant = "thumbnail" if ref.get("original_variant") == "thumbnail" else "original"
        if ref.get("origin") == "gallery" and re.fullmatch(r"gallery-[a-f0-9]{32}", path):
            visuals.append(
                {
                    "thumbnail_url": f"/api/gallery/assets/{path}/media/thumbnail",
                    "original_url": f"/api/gallery/assets/{path}/media/original",
                    "safety": safety,
                }
            )
            continue
        if ref.get("origin") == "local-neons":
            visuals.append(
                {
                    "thumbnail_url": f"/api/local-styles/media/{encoded_path}",
                    "original_url": f"/api/local-styles/media/{encoded_path}",
                    "safety": safety,
                    "preview_only": True,
                }
            )
            continue
        visuals.append(
            {
                "thumbnail_url": f"/media/{source_id}/thumbnail/{encoded_path}",
                "original_url": f"/media/{source_id}/{original_variant}/{encoded_path}",
                "safety": safety,
            }
        )
    return visuals


def attach_visual_urls(results: list[dict[str, Any]], safety_filter: str = "") -> None:
    for result in results:
        result["visuals"] = _visual_urls(result, safety_filter)


def attach_sourcing_visuals(result: dict[str, Any], safety_mode: str) -> None:
    allowed = allowed_safety_levels(safety_mode)
    groups = result.get("slots", {})
    if not isinstance(groups, dict):
        return
    for group in groups.values():
        if not isinstance(group, dict):
            continue
        candidates = group.get("candidates", [])
        if not isinstance(candidates, list):
            continue
        for candidate in candidates:
            if isinstance(candidate, dict):
                candidate["visuals"] = [
                    visual for visual in _visual_urls(candidate) if visual["safety"] in allowed
                ]
