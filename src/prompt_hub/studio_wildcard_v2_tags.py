from __future__ import annotations

import json
import os
import re
from configparser import ConfigParser
from configparser import Error as ConfigError
from pathlib import Path
from typing import TYPE_CHECKING

from prompt_hub.studio_store import StudioError

if TYPE_CHECKING:
    from collections.abc import Callable

TAG_KEYS = ("style", "line", "clothing")
TAG_HEADER = re.compile(r"\[\s*([a-zA-Z][\w-]*)\s*:\s*([^\[\]\r\n]+?)\s*\]")
SQUARE_BRACKETS = str.maketrans("", "", "[]\uff3b\uff3d")
POOL_REF = re.compile(r"__([\w.\-+/*\\]+?)__")
MAX_POOL_BYTES = 1_000_000
MAX_INDEX_DIGITS = len(str(MAX_POOL_BYTES))


def strip_tag_headers(text: str) -> str:
    """Remove metadata and keep bracket delimiters out of model-facing text."""
    return TAG_HEADER.sub("", text).translate(SQUARE_BRACKETS)


def owned_pool_root() -> Path | None:
    setting = os.environ.get("SODA_WILDCARD_INDEX")
    if setting is not None:
        if not setting:
            return None
        index = Path(setting).expanduser()
    else:
        # Only an installed desktop package can opt in via its local pointer.
        for folder in Path(__file__).resolve().parents:
            pointer = folder / "SODA_WILDCARD_INDEX.local"
            if (folder / "PACKAGE_MANIFEST.sha256").is_file() and pointer.is_file():
                try:
                    index = folder / pointer.read_text(encoding="utf-8-sig").strip()
                except (OSError, ValueError) as exc:
                    msg = "Cannot read local Soda wildcard pointer"
                    raise StudioError(msg) from exc
                break
        else:
            return None
    try:
        data = json.loads(index.read_text(encoding="utf-8-sig"))
        if isinstance(data, dict) and data.get("schema") == 1:
            relative = str(data.get("root", ""))
            root = (index.parent / relative).resolve()
            if (
                re.fullmatch(r"versions/[a-f0-9]{20}", relative)
                and root.is_relative_to(index.parent.resolve())
                and root.is_dir()
            ):
                return root
    except (OSError, ValueError) as exc:
        msg = "無法讀取 Soda 自有詞庫索引"
        raise StudioError(msg) from exc
    msg = "Soda 自有詞庫版本或目錄無效"
    raise StudioError(msg)


def impact_wildcard_roots(comfy_root: str) -> tuple[Path, ...]:
    if owned := owned_pool_root():
        return (owned,)
    if not comfy_root:
        return ()
    root = Path(comfy_root).expanduser()
    install = next(
        (path for path in (root, root / "ComfyUI") if (path / "custom_nodes").is_dir()),
        root,
    )
    impact = install / "custom_nodes" / "ComfyUI-Impact-Pack"
    return tuple(path.resolve() for path in (impact / "custom_wildcards", impact / "wildcards"))


def impact_on_demand_cache(roots: tuple[Path, ...]) -> bool:
    if len(roots) == 1:
        return False
    config = ConfigParser(interpolation=None)
    try:
        config.read(roots[-1].parent / "impact-pack.ini", encoding="utf-8-sig")
        limit = config.getfloat("default", "wildcard_cache_limit_mb", fallback=50)
    except (ConfigError, ValueError):
        limit = 50
    remaining = limit * 1024 * 1024
    for root in roots:
        for path in root.rglob("*"):
            if path.suffix not in {".txt", ".yaml", ".yml"} or not path.resolve().is_relative_to(
                root
            ):
                continue
            if {".git", ".github"}.intersection(path.relative_to(root).parts):
                continue
            try:
                remaining -= path.stat().st_size
            except OSError:
                continue
            if remaining <= 0:
                return True
    return False


def impact_txt_files(roots: tuple[Path, ...], namespace: str = "") -> dict[str, Path]:
    files: dict[str, Path] = {}
    on_demand = None
    for root in roots:
        directory = root / namespace
        resolved = directory.resolve()
        if not resolved.is_relative_to(root) or not directory.is_dir():
            continue
        for path in sorted(directory.rglob("*.txt")):
            target = path.resolve()
            if not target.is_relative_to(resolved) or not target.is_file():
                continue
            key = path.relative_to(root).with_suffix("").as_posix().replace(" ", "-").lower()
            if key in files:
                # Full cache loads custom last. On demand, Impact probes the bundled TXT first.
                if on_demand is None:
                    on_demand = impact_on_demand_cache(roots)
                if not on_demand:
                    continue
            files[key] = target
    return files


def impact_pool_entries(ref: str, roots: tuple[Path, ...]) -> list[tuple[str, dict[str, set[str]]]]:
    parts = ref.replace("\\", "/").lower().split("/")
    if any(part in {"", ".", ".."} or "*" in part for part in parts):
        return []
    relative = Path(*parts[:-1], parts[-1] + ".txt")
    for root in roots:
        try:
            path = (root / relative).resolve()
            if (
                path.is_relative_to(root)
                and path.is_file()
                and path.stat().st_size <= MAX_POOL_BYTES
            ):
                return _parse_entries(path.read_text(encoding="utf-8-sig"))
        except (OSError, UnicodeError):
            continue
    return []


def _parse_entries(text: str) -> list[tuple[str, dict[str, set[str]]]]:
    result = []
    tags: dict[str, set[str]] = {}
    for line in text.splitlines():
        if not line.strip():
            continue
        for name, value in TAG_HEADER.findall(line):
            key = name.lower()
            if key in TAG_KEYS and value.strip():
                tags.setdefault(key, set()).add(value.strip())
        if line.lstrip().startswith("#"):
            continue
        entry = strip_tag_headers(line).strip()
        if entry:
            result.append((entry, tags))
            tags = {}
    return result


def wildcard_v2_tags_by_pool(
    pools: list[str], *, comfy_root: str
) -> dict[str, dict[str, list[str]]]:
    roots = impact_wildcard_roots(comfy_root)
    catalogue = {}
    for pool in pools:
        match = POOL_REF.fullmatch(pool)
        if match is None:
            continue
        found: dict[str, set[str]] = {}
        for _, tags in impact_pool_entries(match[1], roots):
            for key, values in tags.items():
                found.setdefault(key, set()).update(values)
        if found:
            catalogue[pool] = {
                key: sorted(values, key=str.casefold) for key, values in found.items()
            }
    return catalogue


def route_tagged_template(
    text: str,
    filters: dict[str, list[str]],
    *,
    comfy_root: str,
    seed: int,
    expand: Callable[[str, int], str],
) -> str:
    text = strip_tag_headers(text)
    wanted = {
        key: {value.casefold() for value in values} for key, values in filters.items() if values
    }
    if not wanted:
        return text

    roots = impact_wildcard_roots(comfy_root)
    matched: set[str] = set()
    choices: list[list[str]] = []
    pieces: list[str | int] = []
    end = 0
    for match in POOL_REF.finditer(text):
        entries = impact_pool_entries(match[1], roots)
        keys = wanted.keys() & {key for _, tags in entries for key in tags}
        if not keys:
            continue
        candidates = [
            entry
            for entry, tags in entries
            if all(wanted[key] & {tag.casefold() for tag in tags.get(key, ())} for key in keys)
        ]
        if not candidates:
            msg = f"詞池 {match[0]} 沒有符合所選標籤的詞條"
            raise StudioError(msg)
        pieces += [text[end : match.start()], len(choices)]
        choices.append(candidates)
        matched.update(keys)
        end = match.end()

    if missing := wanted.keys() - matched:
        msg = f"目前詞池沒有以下標籤分類 {', '.join(sorted(missing))}"
        raise StudioError(msg)

    # Let Impact draw indexes first so literal pipes and nested choices in a selected
    # library row keep their original interpretation in the actual expansion request.
    draw = "\n".join(
        "{" + "|".join(map(str, range(len(candidates)))) + "}" if len(candidates) > 1 else "0"
        for candidates in choices
    )
    picked = (
        expand(draw, seed).splitlines()
        if any(len(items) > 1 for items in choices)
        else ["0"] * len(choices)
    )
    if len(picked) != len(choices) or any(
        not index.isascii()
        or not index.isdecimal()
        or len(index) > MAX_INDEX_DIGITS
        or int(index) >= len(items)
        for index, items in zip(picked, choices, strict=True)
    ):
        msg = "Impact Pack 未返回有效的標籤詞條索引"
        raise StudioError(msg)
    selected = [items[int(index)] for items, index in zip(choices, picked, strict=True)]
    return (
        "".join(selected[item] if isinstance(item, int) else item for item in pieces) + text[end:]
    )
