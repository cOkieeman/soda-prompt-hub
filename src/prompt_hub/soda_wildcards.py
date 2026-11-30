from __future__ import annotations

import json
import re
from typing import TYPE_CHECKING, Any

from prompt_hub.database_support import EntryInput
from prompt_hub.local_sources import SODA_WILDCARDS_CATALOG, SODA_WILDCARDS_ID

if TYPE_CHECKING:
    from pathlib import Path

_ENTRY_ID = re.compile(r"[\w-]+")


def _compiled_prompts(item: dict[str, Any]) -> dict[str, dict[str, str]]:
    compiled = item.get("compiled")
    if not isinstance(compiled, dict) or not compiled:
        message = "Missing Soda-Wildcards compiled prompts"
        raise ValueError(message)
    for family, variants in compiled.items():
        if (
            not isinstance(variants, dict)
            or not variants.get("flex")
            or not all(isinstance(text, str) and text.strip() for text in variants.values())
        ):
            message = f"Invalid Soda-Wildcards prompts for {family}"
            raise ValueError(message)
    return compiled


def _entry(root: Path, catalog: dict[str, Any], item: dict[str, Any]) -> EntryInput:
    entry_id = item["id"]
    if not isinstance(entry_id, str) or not _ENTRY_ID.fullmatch(entry_id):
        message = f"Invalid Soda-Wildcards entry ID: {entry_id!r}"
        raise ValueError(message)
    line, subline = item["line"], item["subline"]
    if not all(isinstance(text, str) and text.strip() for text in (line, subline)):
        message = f"Invalid Soda-Wildcards line for {entry_id}"
        raise ValueError(message)
    title_zh, title_en = item.get("title_zh", ""), item.get("title_en", "")
    title = " / ".join(text for text in (title_zh, title_en) if text)
    if not title:
        message = f"Missing Soda-Wildcards title for {entry_id}"
        raise ValueError(message)
    compiled = _compiled_prompts(item)
    line_label = item.get("line_label") or catalog.get("line_labels", {}).get(line, line)
    subline_label = item.get("subline_label") or catalog.get("subline_labels", {}).get(
        subline, subline
    )
    images = []
    for family in ("krea2", "anima"):
        path = root / "previews" / family / f"{entry_id}.webp"
        if path.is_file() and path.resolve().is_relative_to(root):
            images.append(
                {
                    "path": path.relative_to(root).as_posix(),
                    "model_family": family,
                    "safety": "unrated",
                }
            )
    return EntryInput(
        source_id=SODA_WILDCARDS_ID,
        external_id=entry_id,
        kind="wildcard",
        title=title,
        content=compiled.get("krea2", next(iter(compiled.values())))["flex"],
        category=f"{line}/{subline}",
        language="en",
        safety="unrated",
        source_path=SODA_WILDCARDS_CATALOG,
        metadata={
            **item,
            "title_zh": title_zh,
            "title_en": title_en,
            "line_label": line_label,
            "subline_label": subline_label,
            "tags": list(
                dict.fromkeys([line, subline, line_label, subline_label, *item.get("tags", [])])
            ),
            "image_paths": [ref["path"] for ref in images],
            "image_refs": images,
        },
    )


def load_soda_catalog(root: Path) -> list[EntryInput]:
    root = root.resolve()
    path = (root / SODA_WILDCARDS_CATALOG).resolve()
    if not path.is_relative_to(root):
        message = "Soda-Wildcards catalog points outside the mapped directory"
        raise ValueError(message)
    catalog = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(catalog, dict) or not isinstance(catalog.get("entries"), list):
        message = "Expected Soda-Wildcards catalog with an entries list"
        raise TypeError(message)
    if any(not isinstance(catalog.get(key, {}), dict) for key in ("line_labels", "subline_labels")):
        message = "Invalid Soda-Wildcards line or subline labels"
        raise TypeError(message)
    entries = []
    seen = set()
    for item in catalog["entries"]:
        if not isinstance(item, dict):
            message = "Invalid Soda-Wildcards catalog entry"
            raise TypeError(message)
        entry = _entry(root, catalog, item)
        if entry.external_id in seen:
            message = f"Duplicate Soda-Wildcards entry ID: {entry.external_id}"
            raise ValueError(message)
        seen.add(entry.external_id)
        entries.append(entry)
    return entries
