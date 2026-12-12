from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from threading import RLock
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from prompt_hub.config import Settings

_MAPPING_LOCK = RLock()
SODA_WILDCARDS_ID = "soda-wildcards"
SODA_WILDCARDS_CATALOG = "dist/review_catalog.json"
NAI_RECIPE_SOURCES = {
    "nai-korean": ("韩网配方", "artist_recipe_catalog.jsonl"),
    "nai-whiteboard": ("白板 714 画风", "whiteboard_714_recipes.jsonl"),
}
NAI_INDEX_DIRECTORY = "00_整理索引"


def nai_catalog_path(directory: Path, source_id: str) -> Path:
    """Accept either the dataset root or the directory containing the JSONL itself."""
    name = NAI_RECIPE_SOURCES[source_id][1]
    nested = directory / NAI_INDEX_DIRECTORY / name
    return nested if nested.is_file() else directory / name


def nai_media_root(directory: Path) -> Path:
    return directory.parent if directory.name == NAI_INDEX_DIRECTORY else directory


def soda_wildcards_root(settings: Settings) -> Path:
    return mapped_source_path(
        settings, SODA_WILDCARDS_ID, settings.git_sources_root / "Soda-Wildcards"
    )


def save_local_source_mapping(
    settings: Settings,
    source_id: str,
    path: Path | None,
    data_path: Path | None = None,
    *,
    mode: str = "local",
) -> None:
    """Atomically update one mapping while retaining every other mapping."""
    config = settings.library_root / "sources/local-sources.json"
    with _MAPPING_LOCK:
        mappings, error = local_source_mapping(settings)
        if error:
            raise ValueError(error)
        existing = mappings.get(source_id, {})
        details = dict(existing) if isinstance(existing, dict) else {}
        if mode not in {"local", "remote"}:
            message = "Unsupported source mode"
            raise ValueError(message)
        details["mode"] = mode
        if path is not None:
            details["path"] = str(path)
        if data_path is not None:
            details["data_path"] = str(data_path)
        mappings[source_id] = details
        config.parent.mkdir(parents=True, exist_ok=True)
        descriptor, temporary_name = tempfile.mkstemp(prefix=".local-sources-", dir=config.parent)
        temporary = Path(temporary_name)
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
                json.dump(
                    {"format": "soda-local-sources-v1", "sources": mappings},
                    stream,
                    ensure_ascii=False,
                    indent=2,
                )
                stream.write("\n")
                stream.flush()
                os.fsync(stream.fileno())
            temporary.replace(config)
        finally:
            temporary.unlink(missing_ok=True)


def local_source_mapping(settings: Settings) -> tuple[dict[str, Any], str]:
    """Read explicit local mappings without touching their external directories."""
    config = settings.library_root / "sources/local-sources.json"
    if not config.is_file():
        return {}, ""
    try:
        return _read_mapping(config), ""
    except (OSError, ValueError, TypeError):
        # A malformed mapping must never trigger a replacement Git download.
        return {}, "本地映射配置无效。已禁止自动拉取资料。"


def _read_mapping(config: Path) -> dict[str, Any]:
    raw = json.loads(config.read_text(encoding="utf-8-sig"))
    if not isinstance(raw, dict) or raw.get("format") != "soda-local-sources-v1":
        message = "Unsupported local source configuration"
        raise ValueError(message)
    sources = raw.get("sources")
    if not isinstance(sources, dict):
        message = "Local sources must be an object"
        raise TypeError(message)
    return sources


def mapped_source_path(settings: Settings, source_id: str, default: Path) -> Path:
    mappings, _ = local_source_mapping(settings)
    details = mappings.get(source_id)
    if (
        not isinstance(details, dict)
        or details.get("mode") == "remote"
        or not isinstance(details.get("path"), str)
    ):
        return default
    path = Path(details["path"]).expanduser()
    return path if path.is_absolute() else default


def mapped_catalogue_path(settings: Settings, source_id: str) -> Path | None:
    mappings, _ = local_source_mapping(settings)
    details = mappings.get(source_id)
    if (
        not isinstance(details, dict)
        or details.get("mode") == "remote"
        or not isinstance(details.get("data_path"), str)
    ):
        return None
    candidate = Path(details["data_path"]).expanduser()
    return candidate if candidate.is_absolute() else None
