"""Read local NovelAI recipe indexes without copying images or full sample metadata."""

from __future__ import annotations

import hashlib
import json
import math
import re
from dataclasses import asdict
from pathlib import PurePosixPath
from typing import TYPE_CHECKING, Any

from prompt_hub.database_support import EntryInput
from prompt_hub.local_sources import NAI_RECIPE_SOURCES, nai_catalog_path, nai_media_root

if TYPE_CHECKING:
    from collections.abc import Iterator
    from pathlib import Path

_LOW_STEP_LIMIT = 22
_WEIGHT = re.compile(r"^\s*-?(?:\d+(?:\.\d*)?|\.\d+)::\s*")
_ARTIST = re.compile(r"^artist:\s*", re.IGNORECASE)


def _rows(path: Path) -> Iterator[dict[str, Any]]:
    with path.open(encoding="utf-8-sig") as source:
        for number, line in enumerate(source, 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
            except ValueError as error:
                message = f"{path.name} 第 {number} 行 JSON 无效"
                raise ValueError(message) from error
            if not isinstance(row, dict):
                message = f"{path.name} 第 {number} 行需要一个 JSON 对象"
                raise TypeError(message)
            yield row


def _text(row: dict[str, Any], key: str) -> str:
    value = row.get(key)
    if value is None:
        return ""
    if not isinstance(value, str):
        message = f"NovelAI 配方字段 {key} 需要文本"
        raise TypeError(message)
    return value.strip()


def _parameters(row: dict[str, Any]) -> dict[str, Any]:
    steps = row.get("steps")
    if type(steps) is not int or steps <= 0:
        steps = None
    params = {
        "steps": steps,
        "is_low_step_style": steps is not None and steps <= _LOW_STEP_LIMIT,
        "sampler": _text(row, "sampler"),
        "noise_schedule": _text(row, "noise_schedule"),
    }
    for key, value in (
        ("scale", row.get("scale", row.get("cfg"))),
        ("cfg_rescale", row.get("cfg_rescale")),
    ):
        if type(value) is int or (isinstance(value, float) and math.isfinite(value)):
            params[key] = round(value, 10)
    return params


def _sample_settings(index: Path, rows: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Korean recipes describe groups. Use only the exact representative image's settings."""
    path = index.with_name("all_metadata_index.jsonl")
    if not path.is_file() or not path.resolve().is_relative_to(index.parent.resolve()):
        return {}
    samples = {_text(row, "sample_id"): _text(row, "sample_path") for row in rows}
    settings = {}
    for row in _rows(path):
        sample_id = _text(row, "id")
        if not sample_id or samples.get(sample_id) != _text(row, "path"):
            continue
        generation = row.get("generation")
        if isinstance(generation, dict):
            settings[sample_id] = {
                "source_model": _text(row, "model"),
                **_parameters(generation),
            }
    return settings


def _whiteboard_images(root: Path, rows: list[dict[str, Any]]) -> dict[str, str]:
    # The whiteboard index stores only basenames. Match unambiguous names in one pass,
    # without opening any image or following directory junctions.
    names = {_text(row, "file_name") for row in rows}
    names.discard("")
    if not names:
        return {}
    matches: dict[str, str] = {}
    for directory, children, files in root.walk():
        children[:] = [
            name
            for name in children
            if not name.startswith(".") and not (directory / name).is_junction()
        ]
        for name in names.intersection(files):
            if name.casefold().endswith(".png"):
                image = directory / name
                matches[name] = "" if name in matches else image.relative_to(root).as_posix()
    return matches


def _preview(root: Path, relative: str, identifier: str) -> dict[str, Any]:
    path = PurePosixPath(relative)
    suffix = path.suffix.casefold()
    if (
        suffix in {".webp", ".png", ".jpg", ".jpeg"}
        and not path.is_absolute()
        and ".." not in path.parts
        and "\\" not in relative
        and ":" not in relative
        and (root / path).resolve().is_relative_to(root)
        and (root / path).is_file()
    ):
        return {
            "image_paths": [path.as_posix()],
            "image_refs": [{"path": identifier + suffix, "safety": "unrated"}],
        }
    return {"image_paths": [], "image_refs": []}


def _korean_recipe(
    row: dict[str, Any], settings: dict[str, dict[str, Any]]
) -> tuple[str, str, dict[str, Any]]:
    sample_id = _text(row, "sample_id")
    base = _text(row, "artist_string")
    characters = []
    for item in row.get("character_artist_strings", []):
        if not isinstance(item, dict) or type(item.get("slot")) is not int or item["slot"] < 1:
            message = f"{sample_id} 角色画师栏无效"
            raise ValueError(message)
        if text := _text(item, "artist_string"):
            characters.append({"slot": item["slot"], "artist_string": text})
    # Some recipes have no global artist at all. Keep the slot assignments for the editor.
    slots = ", ".join(item["artist_string"] for item in characters)
    artists = [
        _ARTIST.sub("", _WEIGHT.sub("", token).strip(": "))
        for token in (base + "," + slots).split(",")
        if token.strip()
    ]
    models = list(row.get("model_counts", {}))
    rank = row.get("rank", "")
    metadata = {
        "artist_string": base,
        "character_artist_strings": characters,
        "sample_id": sample_id,
        "rank": rank,
        "artists": list(dict.fromkeys(filter(None, artists))),
        "tags": [
            sample_id,
            row["recipe_key"],
            *models,
            *row.get("color_label_counts", {}),
            *row.get("line_label_counts", {}),
        ],
        "source_model": ", ".join(models),
        **settings.get(sample_id, _parameters(row)),
    }
    return f"韩网 #{rank} · {sample_id}", base or slots, metadata


def _whiteboard_recipe(row: dict[str, Any]) -> tuple[str, str, dict[str, Any]]:
    artists = row.get("artists", [])
    if not isinstance(artists, list) or any(not isinstance(name, str) for name in artists):
        message = "白板画师列表无效"
        raise TypeError(message)
    model = _text(row, "source_model")
    name = _text(row, "file_name")
    metadata = {
        "file_name": name,
        "raw_prompt": _text(row, "raw_prompt"),
        "source_model": model,
        "artists": artists,
        "tags": [row["id"], name, model],
        **_parameters(row),
    }
    return f"白板 {row['id']}", _text(row, "clean_style_prompt"), metadata


def load_nai_catalog(directory: Path, source_id: str) -> tuple[str, list[EntryInput]]:
    directory = directory.resolve()
    root = nai_media_root(directory)
    index = nai_catalog_path(directory, source_id)
    if not index.resolve().is_relative_to(directory):
        message = "NovelAI 索引超出映射目录"
        raise ValueError(message)
    rows = list(_rows(index))
    whiteboard = source_id == "nai-whiteboard"
    images = _whiteboard_images(root, rows) if whiteboard else {}
    samples = {} if whiteboard else _sample_settings(index, rows)
    entries = []
    seen = set()
    digest = hashlib.sha256(index.name.encode())
    for row in rows:
        identifier = _text(row, "id" if whiteboard else "recipe_key")
        if not re.fullmatch(r"[\w-]+", identifier) or identifier in seen:
            message = f"{index.name} 配方编号无效或重复 {identifier}"
            raise ValueError(message)
        seen.add(identifier)
        if whiteboard:
            title, content, metadata = _whiteboard_recipe(row)
            relative = images.get(metadata["file_name"], "")
        else:
            title, content, metadata = _korean_recipe(row, samples)
            relative = _text(row, "sample_path")
        if not content:
            message = f"{index.name} 配方 {identifier} 缺少可用画风词"
            raise ValueError(message)
        label = ", ".join(_ARTIST.sub("", artist) for artist in metadata["artists"][:2])
        entry = EntryInput(
            source_id=source_id,
            external_id=identifier,
            kind="style",
            title=f"{title} · {label}" if label else title,
            content=content,
            negative_content=_text(row, "negative_prompt"),
            category=NAI_RECIPE_SOURCES[source_id][0],
            model_family="novelai",
            safety="unrated",
            source_path=index.relative_to(directory).as_posix(),
            metadata={**metadata, **_preview(root, relative, identifier)},
        )
        entries.append(entry)
        digest.update(json.dumps(asdict(entry), ensure_ascii=False, sort_keys=True).encode())
    return "local:" + digest.hexdigest(), entries
