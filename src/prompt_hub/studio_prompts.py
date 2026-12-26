from __future__ import annotations

import json
import random
import re
import subprocess
import sys
from contextlib import closing
from functools import cache
from http import HTTPStatus
from http.client import HTTPConnection, HTTPException
from pathlib import Path
from string import Template
from typing import TYPE_CHECKING, Any
from urllib.request import Request, urlopen

import numpy as np

from prompt_hub.studio_store import (
    FIELDS,
    MAX_WILDCARD_CHARS,
    WILDCARD_V2_FAMILIES,
    StudioError,
    StudioStore,
    valid_soda_pool_key,
    wildcard_v2_active,
    wildcard_v2_slot_text_field,
)
from prompt_hub.studio_wildcard_v2_tags import (
    impact_on_demand_cache,
    impact_txt_files,
    impact_wildcard_roots,
    owned_pool_root,
    route_tagged_template,
    strip_tag_headers,
)

if TYPE_CHECKING:
    from collections.abc import Callable

V2_WILDCARD = re.compile(r"__([\w.\-+/*\\]+?)__")
SODA_CHOICE = re.compile(r"(?<!\\)\{((?:[^{}]|(?<=\\)[{}])*?)(?<!\\)\}")
SODA_WEIGHT = re.compile(r"^\s*(-?(?:\d+(?:\.\d*)?|\.\d+))::")
SODA_REPETITION = re.compile(r"(\d+)#(" + V2_WILDCARD.pattern + ")")
V2_COMFY_PORT = 8190
V2_TEMPLATE_PATH = Path(__file__).with_name("studio_wildcard_v2_templates.json")
SODA_WHOLE_NAMESPACES = {f"soda_{family}" for family in WILDCARD_V2_FAMILIES} | {"00_新母库快捷"}
V2_WHOLE_POOL_KEYS = {
    "moss_lora_v2/all",
    "moss_lora_v2/anima/editorial_design",
    "moss_lora_v2/anima/editorial_world",
    "moss_lora_v2/nl/editorial_design",
    "moss_lora_v2/nl/editorial_world",
    "moss_lora_v2/world/creature",
    "moss_lora_v2/world/scenery",
    "moss_lora_v2/world/still_life",
}
V2_GENERIC_CHARACTER_TAGS = {
    "1boy",
    "1girl",
    "1gril",
    "1man",
    "1woman",
    "adult",
    "adult female",
    "adult male",
    "adult man",
    "adult woman",
    "female",
    "girl",
    "male",
    "man",
    "one adult man",
    "one adult woman",
    "one girl",
    "one man",
    "one person",
    "one woman",
    "person",
    "single man",
    "single person",
    "single woman",
    "solo",
    "woman",
    "young adult woman",
    "young woman",
    "单人",
    "單人",
    "成年女性",
    "成年男性",
}
V2_SLOT_LABELS = {
    "layout": "版式構圖",
    "style": "畫風",
    "character": "角色",
    "outfit": "服裝",
    "action": "動作",
    "scene_light": "場景與光影",
    "test_lighting": "測試光線",
    "lighting": "光線",
}


def seed_value(start: int, mode: str, index: int, limit: int = 2**53) -> int:
    if mode == "random":
        return random.SystemRandom().randrange(0, limit)
    return (start + index) % limit if mode == "increment" else start % limit


def expand_local(
    text: str,
    seed: int,
    wordlists: dict[str, list[str]] | Callable[[str], list[str]],
    *,
    is_impact_alias: Callable[[str], bool] | None = None,
) -> str:
    if not isinstance(wordlists, dict):
        return _expand_impact_txt(text, seed, wordlists, is_impact_alias)
    generator = random.Random(seed)  # noqa: S311 - seeded visual sampling, never used for credentials
    for _ in range(32):
        previous = text

        def replace_wordlist(match: re.Match[str]) -> str:
            options = wordlists.get(match.group(1))
            return generator.choice(options) if options else match.group(0)

        text = re.sub(r"__([\w/-]+)__", replace_wordlist, text)

        def replace_choice(match: re.Match[str]) -> str:
            options = match.group(1).split("|")
            choices, weights = [], []
            for option in options:
                weighted = re.fullmatch(r"(\d+(?:\.\d+)?)::(.*)", option, re.DOTALL)
                choices.append(weighted.group(2) if weighted else option)
                weights.append(float(weighted.group(1)) if weighted else 1.0)
            if not any(weights):
                msg = "隨機選項至少需要一個大於零的權重"
                raise StudioError(msg)
            return generator.choices(choices, weights=weights, k=1)[0]

        text = re.sub(r"\{([^{}]*\|[^{}]*)\}", replace_choice, text)
        if text == previous:
            return text
    msg = "詞庫循環引用或巢狀層數過多"
    raise StudioError(msg)


def _draw_impact_options(
    options: list[str], generator: np.random.Generator, count: int | None = None
) -> list[str]:
    weights = np.array(
        [float(match[1]) if (match := SODA_WEIGHT.match(option)) else 1.0 for option in options]
    )
    total = weights.sum()
    if not np.isfinite(total) or total <= 0 or (weights < 0).any():
        msg = "Impact 詞池需要非負權重及至少一個可選詞條"
        raise StudioError(msg)
    if count is not None and (count > len(options) or (len(options) == 1 and total <= 1)):
        indexes = generator.permutation(len(options))
    else:
        try:
            indexes = np.atleast_1d(
                generator.choice(len(options), size=count, replace=False, p=weights / total)
            )
        except ValueError as error:
            msg = "Impact 多選數量超過可抽取的詞條數"
            raise StudioError(msg) from error
    return [SODA_WEIGHT.sub("", options[index], count=1) for index in indexes]


def _impact_choice(
    match: re.Match[str], generator: np.random.Generator, load_pool: Callable[[str], list[str]]
) -> str:
    options = match[1].split("|")
    parts = options[0].split("$$", 2)
    separator = " "
    count = 1
    if len(parts) > 1:
        selection, *joiner, options[0] = parts
        bounds = re.fullmatch(r"(\d+)(?:-(\d+))?|-(\d+)", selection)
        if bounds is None:
            msg = "Impact 多選數量格式有誤"
            raise StudioError(msg)
        separator = joiner[0] if joiner else " "
        if len(options) == 1 and (pool := V2_WILDCARD.fullmatch(options[0])):
            options = load_pool(pool[1])
        low = int(bounds[1] or 1)
        high = int(bounds[2] or bounds[3] or low)
        if high < low:
            msg = "Impact 多選數量範圍有誤"
            raise StudioError(msg)
        available_high = min(high, len(options))
        count = int(generator.integers(low, available_high + 1)) if low < available_high else low
    return separator.join(_draw_impact_options(options, generator, count))


def _repeat_impact_ref(match: re.Match[str]) -> str:
    count = int(match[1])
    ref = match[2]
    if count * (len(ref) + 1) > MAX_WILDCARD_CHARS:
        msg = "Impact 詞池重複次數超出提示詞長度限制"
        raise StudioError(msg)
    return "|".join([ref] * count) if count else "____"


def _expand_impact_txt(
    text: str,
    seed: int,
    load_pool: Callable[[str], list[str]],
    is_alias: Callable[[str], bool] | None,
) -> str:
    # Impact resolves choices before it touches the selected TXT references.
    generator = np.random.default_rng(seed)

    def draw(match: re.Match[str]) -> str:
        options = load_pool(match[1])
        if options and is_alias and is_alias(match[1]):
            return str(generator.choice(options))
        return _draw_impact_options(options, generator)[0]

    for _ in range(99):
        text = SODA_REPETITION.sub(_repeat_impact_ref, text)
        if SODA_CHOICE.search(text):
            text = SODA_CHOICE.sub(lambda match: _impact_choice(match, generator, load_pool), text)
            continue
        if not V2_WILDCARD.search(text):
            return text
        text = V2_WILDCARD.sub(draw, text)
    msg = "詞庫循環引用或巢狀層數過多"
    raise StudioError(msg)


def _resolve_field_refs(
    text: str, seed: int, config: dict[str, Any], endpoint: str, *, local_only: bool
) -> str:
    if V2_WILDCARD.search(text):
        root = owned_pool_root()
        if root or local_only:
            roots = (root,) if root else impact_wildcard_roots(config.get("comfy_root", ""))
            files = impact_txt_files(roots)
            text = _expand_panel_refs(text, seed, files, strict=local_only)
    if re.search(r"__[\w/-]+__", text):
        if local_only:
            msg = "無法在本機展開詞庫引用"
            raise StudioError(msg)
        endpoint = endpoint.rstrip("/")
        request = Request(  # noqa: S310 - HTTP(S) endpoint validated by the connection or source adapter
            f"{endpoint}/impact/wildcards",
            data=json.dumps({"text": text, "seed": seed}).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urlopen(request, timeout=20) as response:  # noqa: S310 - HTTP(S) endpoint validated by the connection or source adapter
                text = json.load(response)["text"]
        except (OSError, ValueError, KeyError) as error:
            msg = "外部詞庫無法展開，請檢查 ComfyUI 地址或匯入所需 TXT"
            raise StudioError(msg) from error
        if re.search(r"__[\w/-]+__", text):
            msg = "部分 Wildcard 找不到對應詞庫，請檢查名稱"
            raise StudioError(msg)
    return text


def expand_fields(  # noqa: PLR0913 - previews must explicitly prohibit remote expansion
    store: StudioStore,
    recipe: dict[str, Any],
    *,
    text_seed: int,
    config: dict[str, Any],
    locked: dict[str, str] | None = None,
    local_only: bool = False,
) -> dict[str, Any]:
    wordlists = {
        item["name"]: [
            line.strip()
            for line in item["content"].splitlines()
            if line.strip() and not line.lstrip().startswith("#")
        ]
        for item in store.wordlists()
    }
    expanded: dict[str, Any] = {}
    debug = ""
    for offset, name in enumerate(FIELDS):
        text = str(recipe[name])
        if name == "prefix" and recipe.get("prefix_rows"):
            text = ", ".join(
                str(row.get("text", "")).strip().rstrip(",")
                for row in recipe["prefix_rows"]
                if row.get("enabled", True)
            )
        if recipe["locks"].get(name) and locked and name in locked:
            expanded[name] = locked[name]
            continue
        if name == "body" and recipe["text_mode"] == "raffle":
            options = {
                "exclude_taglists_containing": "",
                "taglists_must_include": "",
                "filter_out_tags": "",
                "use_general": True,
                "use_questionable": False,
                "use_sensitive": False,
                "use_explicit": False,
                "exclude_tag_categories": "",
                **recipe["raffle"],
                "seed": text_seed,
            }
            try:
                result = subprocess.run(  # noqa: S603 - local configured executable, argument list and no shell
                    [
                        sys.executable,
                        "-X",
                        "utf8",
                        str(Path(__file__).with_name("studio_raffle.py")),
                    ],
                    input=json.dumps({"root": config.get("comfy_root", ""), "options": options}),
                    text=True,
                    encoding="utf-8",
                    capture_output=True,
                    timeout=90,
                    check=True,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                value = json.loads(result.stdout.strip().splitlines()[-1])
            except (subprocess.SubprocessError, ValueError, IndexError) as error:
                detail = getattr(error, "stderr", "") or str(error)
                msg = f"Raffle 抽詞失敗，請檢查詞池與設定。{detail[-700:]}"
                raise StudioError(msg) from error
            text = "\n\n".join(part for part in (text, value["text"]) if part.strip())
            debug = value["debug"]
        if recipe["text_mode"] != "manual":
            text = expand_local(text, text_seed + offset, wordlists)
            text = _resolve_field_refs(
                text,
                text_seed + offset,
                config,
                str(recipe.get("comfy_url", "")),
                local_only=local_only,
            )
        expanded[name] = text
    expanded["positive"] = "\n\n".join(
        expanded[name] for name in ("prefix", "body", "suffix") if expanded[name].strip()
    )
    expanded["text_seed"] = text_seed
    expanded["debug"] = debug
    return expanded


def _expand_panel_refs(text: str, seed: int, files: dict[str, Path], *, strict: bool) -> str:
    def load(ref: str) -> list[str]:
        key = ref.replace(chr(92), "/").lower()
        if key not in files:
            msg = f"找不到本機詞庫 {key}"
            raise StudioError(msg)
        return _read_soda_txt(files[key])

    if not strict and not all(ref.lower() in files for ref in V2_WILDCARD.findall(text)):
        return text
    return expand_local(text, seed, load)


def _literal_slot(value: str, label: str) -> str:
    if not value.strip():
        msg = f"請填寫固定{label}提示詞"
        raise StudioError(msg)
    if (
        V2_WILDCARD.search(value)
        or re.search(r"\{[^{}]*\}", value)
        or any(line.lstrip().startswith("#") for line in value.splitlines())
    ):
        msg = f"固定{label}需要直接填寫文字，不能使用通配符、隨機選項或註解"
        raise StudioError(msg)
    return value


def _generic_v2_character(value: str) -> bool:
    tags = {
        " ".join(part.replace("_", " ").split())
        for part in re.split(r"[,，.。\r\n]+", value.casefold())
    }
    tags.discard("")
    return bool(tags) and tags <= V2_GENERIC_CHARACTER_TAGS


def _matches_impact_alias(key: str, pool: str) -> bool:
    if key.startswith("*/") or ("/" not in key and "*" not in key):
        base = key.removeprefix("*/")
        return f"/{base}/" in f"/{pool}/"
    if "*" not in key:
        return False
    pattern = re.escape(key).replace(r"\*", ".*")
    return re.match(pattern, f"{pool}/") is not None


def _is_v2_whole_pool(key: str, whole_pools: set[str] = V2_WHOLE_POOL_KEYS) -> bool:
    key = key.replace("\\", "/").lower()
    return (
        key.partition("/")[0] in SODA_WHOLE_NAMESPACES
        or key in whole_pools
        or key.startswith("moss_lora_v2/world/")
        or any(_matches_impact_alias(key, pool) for pool in whole_pools)
    )


def wildcard_v2_scene_pools(pools: list[str]) -> list[str]:
    whole_pools = V2_WHOLE_POOL_KEYS | {
        match[1].lower()
        for pool in pools
        if (match := V2_WILDCARD.fullmatch(pool))
        and match[1].partition("/")[0].lower() in SODA_WHOLE_NAMESPACES
    }
    return [
        pool
        for pool in pools
        if (match := V2_WILDCARD.fullmatch(pool)) and not _is_v2_whole_pool(match[1], whole_pools)
    ]


def _v2_slot(
    options: dict[str, Any],
    profile: dict[str, Any],
    slot: str,
    *,
    default: str = "",
) -> str:
    mode = options[f"{slot}_mode"]
    if mode in ("none", "preset"):
        return ""
    label = V2_SLOT_LABELS[slot]
    if mode == "fixed":
        value = _literal_slot(options[wildcard_v2_slot_text_field(slot)], label)
        if slot == "character" and _generic_v2_character(value):
            return Template(profile["generic_character"]).substitute(
                value=value.rstrip(" ,，.。\t\r\n"),
            )
        return value
    pool = options[f"{slot}_pool"].strip()
    if not pool and default:
        return default
    match = V2_WILDCARD.fullmatch(pool)
    if match is None:
        msg = f"請選擇{label}詞池或填寫 Impact 通配符引用 __詞池名稱__"
        raise StudioError(msg)
    if _is_v2_whole_pool(match[1]):
        msg = "整句詞池只能單獨使用，請改選人物場景或槽位詞池"
        raise StudioError(msg)
    return pool


def _v2_independent_defaults(profile: dict[str, Any], preset: str) -> dict[str, str]:
    defaults = {slot: profile["defaults"][slot] for slot in ("character", "outfit", "action")}
    return (
        defaults
        | profile["scene_presets"][preset]
        | {"test_lighting": profile["defaults"]["lighting"]}
    )


def wildcard_v2_default_pools() -> dict[str, dict[str, dict[str, list[str]]]]:
    profiles = json.loads(V2_TEMPLATE_PATH.read_text(encoding="utf-8"))
    recommendations = {}
    for family, profile in profiles.items():
        bundled = {slot: profile["defaults"][slot] for slot in ("character", "lighting")}
        bundled["theme"] = profile["bundled"]
        defaults = {"bundled": bundled} | {
            preset: _v2_independent_defaults(profile, preset) for preset in profile["scene_presets"]
        }
        recommendations[family] = {
            preset: {
                slot: [match[0] for match in V2_WILDCARD.finditer(value)]
                for slot, value in values.items()
            }
            for preset, values in defaults.items()
        }
    return recommendations


def _v2_template(recipe: dict[str, Any], *, workflow_style: str = "") -> str:
    options = recipe["wildcard_v2"]
    if str(recipe["comfy_url"]).rstrip("/") not in {
        "http://127.0.0.1:8190",
        "http://localhost:8190",
    }:
        msg = "Wildcard V2 需要本機 ComfyUI http://127.0.0.1:8190"
        raise StudioError(msg)
    if options["layout"] == "soda":
        return _soda_template(options, workflow_style)
    profile = json.loads(V2_TEMPLATE_PATH.read_text(encoding="utf-8"))[options["family"]]
    defaults = profile["defaults"]
    segment = Template(profile["segment"])
    style = (
        workflow_style if options["style_mode"] == "preset" else _v2_slot(options, profile, "style")
    )
    if options["layout"] == "bundled":
        style = Template(profile["bundled_style_segment"]).substitute(value=style) if style else ""
        lighting = _v2_slot(options, profile, "lighting", default=defaults["lighting"])
        if (
            options["character_mode"] == "random"
            and not options["character_pool"].strip()
            and lighting == defaults["lighting"]
            and not any(options["tag_filters"].values())
        ):
            return Template(profile["random"]).substitute(style=style)
        character = _v2_slot(options, profile, "character", default=defaults["character"])
        character_segment = Template(profile["bundled_character_segment"])
        return Template(profile["bundled"]).substitute(
            style=style,
            character=character_segment.substitute(value=character) if character else "",
            lighting=segment.substitute(value=lighting) if lighting else "",
        )
    defaults = _v2_independent_defaults(profile, options["scene_preset"])
    segments = profile["independent_segments"]
    scene_slot = "scene_light" if options["test_lighting_mode"] == "none" else "test_lighting"
    values = {
        slot: _v2_slot(options, profile, slot, default=defaults[slot])
        for slot in ("layout", "character", "outfit", "action")
    }
    values["style"] = style
    values["scene_light"] = _v2_slot(options, profile, scene_slot, default=defaults[scene_slot])
    substitutions = {
        slot: Template(segments.get(slot, segments["default"])).substitute(value=value)
        if value
        else ""
        for slot, value in values.items()
    }
    return Template(profile["independent"]).substitute(substitutions)


def _request_v2_impact(
    method: str,
    path: str,
    payload: bytes | None,
    *,
    operation: str,
) -> object:
    try:
        with closing(HTTPConnection("127.0.0.1", V2_COMFY_PORT, timeout=20)) as connection:
            connection.request(
                method,
                path,
                body=payload,
                headers={"Content-Type": "application/json"} if payload is not None else {},
            )
            with connection.getresponse() as response:
                status = response.status
                result = json.load(response) if status == HTTPStatus.OK else None
    except (HTTPException, OSError, ValueError) as error:
        msg = f"無法讀取本機 Impact Pack {operation}，請確認 ComfyUI 與 Impact Pack 已啟動"
        raise StudioError(msg) from error
    if status != HTTPStatus.OK:
        msg = f"Impact Pack {operation}失敗，HTTP {status}"
        raise StudioError(msg)
    return result


def list_wildcard_v2_pools() -> list[str]:
    if owned := owned_pool_root():
        return sorted(f"__{key}__" for key in impact_txt_files((owned,)))
    result = _request_v2_impact("GET", "/impact/wildcards/list", None, operation="詞庫列表")
    pools = result.get("data") if isinstance(result, dict) else None
    if not isinstance(pools, list):
        msg = "Impact Pack 詞庫列表格式有誤"
        raise StudioError(msg)
    return sorted({pool for pool in pools if isinstance(pool, str) and V2_WILDCARD.fullmatch(pool)})


def _owned_expander(root: Path) -> Callable[[str, int], str]:
    files = impact_txt_files((root,))
    read = cache(_read_soda_txt)

    def load(ref: str) -> list[str]:
        key = ref.replace(chr(92), "/").lower()
        if key in files:
            return read(files[key])
        return [line for path in _prefix_pool_paths(key, files) for line in read(path)]

    def expand(text: str, seed: int) -> str:
        result = strip_tag_headers(expand_local(strip_tag_headers(text), seed, load))
        if not result.strip() or V2_WILDCARD.search(result):
            msg = "自有詞庫未完整展開"
            raise StudioError(msg)
        return result

    return expand


def _expand_v2(text: str, seed: int) -> str:
    if owned := owned_pool_root():
        return _owned_expander(owned)(text, seed)
    request_data = {"text": strip_tag_headers(text), "seed": seed}
    payload = json.dumps(request_data, ensure_ascii=False).encode("utf-8")
    result = _request_v2_impact("POST", "/impact/wildcards", payload, operation="抽詞")
    expanded = result.get("text") if isinstance(result, dict) else None
    cleaned = strip_tag_headers(expanded) if isinstance(expanded, str) else ""
    if not cleaned.strip() or V2_WILDCARD.search(cleaned):
        msg = "Impact Pack 未完整展開 Wildcard V2，請確認詞庫已安裝並重新載入"
        raise StudioError(msg)
    return cleaned


def _soda_pool_ref(options: dict[str, Any]) -> str:
    suffix = "_21x9" if options["soda_wide"] else ""
    return f"soda_{options['family']}/{options['soda_pool']}{suffix}".lower()


def _soda_template(options: dict[str, Any], workflow_style: str) -> str:
    prefixes = []
    for slot in ("style", "character"):
        mode = options[f"{slot}_mode"]
        if mode == "fixed":
            prefixes.append(_literal_slot(options[slot], V2_SLOT_LABELS[slot]))
        elif slot == "style" and mode == "preset":
            prefixes.append(workflow_style)
    parts = [part.strip().rstrip(" ,，.。!?\uff01\uff1f").strip() for part in prefixes]
    parts.append(f"__{_soda_pool_ref(options)}__")
    separator = ", " if options["family"] == "anima" else ". "
    return separator.join(filter(None, parts))


def _soda_pool_files(comfy_root: str, family: str) -> dict[str, Path]:
    files = impact_txt_files(impact_wildcard_roots(comfy_root), f"soda_{family}")
    return {
        key: path
        for key, path in files.items()
        if valid_soda_pool_key(key.split("/", 1)[1].removesuffix("_21x9"))
    }


def soda_pool_catalogue(comfy_root: str) -> dict[str, dict[str, dict[str, bool]]]:
    catalogue: dict[str, dict[str, dict[str, bool]]] = {}
    for family in WILDCARD_V2_FAMILIES:
        pools: dict[str, dict[str, bool]] = {}
        for ref in _soda_pool_files(comfy_root, family):
            key = ref.split("/", 1)[1]
            variants = pools.setdefault(key.removesuffix("_21x9"), {"flex": False, "wide": False})
            variants["wide" if key.endswith("_21x9") else "flex"] = True
        catalogue[family] = pools
    return catalogue


def _check_slot_aliases(text: str, comfy_root: str) -> None:
    aliases = [key for key in V2_WILDCARD.findall(text) if "*" in key or "/" not in key]
    if not aliases:
        return
    roots = impact_wildcard_roots(comfy_root)
    whole_pools = V2_WHOLE_POOL_KEYS | {
        ref for namespace in SODA_WHOLE_NAMESPACES for ref in impact_txt_files(roots, namespace)
    }
    if any(_is_v2_whole_pool(key, whole_pools) for key in aliases):
        msg = "整句詞池只能單獨使用，請改選人物場景或槽位詞池"
        raise StudioError(msg)


def _read_soda_txt(path: Path) -> list[str]:
    try:
        content = path.read_text(encoding="utf-8-sig")
    except (OSError, UnicodeError) as error:
        msg = f"本機無法讀取 Soda-Wildcards 詞池 {path.stem}"
        raise StudioError(msg) from error
    return [
        row.strip()
        for row in content.splitlines()
        if row.strip() and not row.lstrip().startswith("#")
    ]


def _prefix_pool_paths(ref: str, others: dict[str, Path]) -> list[Path]:
    if not _is_v2_whole_pool(ref):
        if ref in others:
            return [others[ref]]
        if matches := [
            path
            for key, path in others.items()
            if _matches_impact_alias(ref, key) and not _is_v2_whole_pool(key)
        ]:
            return matches
    msg = f"本機找不到 Soda-Wildcards 引用 {ref}"
    raise StudioError(msg)


def _soda_expander(options: dict[str, Any], comfy_root: str) -> Callable[[str, int], str]:
    files = _soda_pool_files(comfy_root, options["family"])
    selected = _soda_pool_ref(options)
    if selected not in files:
        msg = f"本機找不到 Soda-Wildcards 詞池 {selected}，請檢查 ComfyUI 目錄與已同步的詞庫"
        raise StudioError(msg)
    if options["soda_expansion"] == "impact":
        return _expand_v2
    roots = impact_wildcard_roots(comfy_root)
    read_file = cache(_read_soda_txt)
    on_demand = cache(lambda: impact_on_demand_cache(roots))

    @cache
    def prefix_files() -> dict[str, Path]:
        return impact_txt_files(roots)

    @cache
    def load_pool(ref: str) -> list[str]:
        ref = ref.replace("\\", "/").lower()
        if ref in files:
            return read_file(files[ref])
        return [row for path in _prefix_pool_paths(ref, prefix_files()) for row in read_file(path)]

    def is_alias(ref: str) -> bool:
        key = ref.replace("\\", "/").lower()
        return "*" in key or ("/" not in key and key not in prefix_files() and not on_demand())

    def expand(text: str, seed: int) -> str:
        result = strip_tag_headers(expand_local(text, seed, load_pool, is_impact_alias=is_alias))
        if not result.strip() or V2_WILDCARD.search(result):
            msg = "本機未完整展開 Soda-Wildcards，請檢查空詞池或循環引用"
            raise StudioError(msg)
        return result

    return expand


def _prepare_v2_batch(recipe: dict[str, Any], config: dict[str, Any]) -> list[dict[str, Any]]:
    workflow_style = str(config.get("wildcard_v2_workflow_style") or "")
    template = _v2_template(recipe, workflow_style=workflow_style)
    options = recipe["wildcard_v2"]
    soda = options["layout"] == "soda"
    filters = {} if soda else options["tag_filters"]
    comfy_root = str(config.get("comfy_root") or "")
    if owned := owned_pool_root():
        expand = _owned_expander(owned)
    else:
        expand = _soda_expander(options, comfy_root) if soda else _expand_v2
    dynamic_style = (
        soda
        and options["style_mode"] == "preset"
        and (V2_WILDCARD.search(workflow_style) or SODA_CHOICE.search(workflow_style))
    )
    if dynamic_style and any(_is_v2_whole_pool(key) for key in V2_WILDCARD.findall(workflow_style)):
        msg = "整句詞池只能單獨使用，請改選畫風詞池"
        raise StudioError(msg)
    _check_slot_aliases(template, comfy_root)
    rows = []
    for index in range(recipe["count"]):
        text_seed = seed_value(recipe["text_seed"], "increment", index)
        if dynamic_style:
            template = _soda_template(options, expand(workflow_style, text_seed))
        routed = route_tagged_template(
            template,
            filters,
            comfy_root=comfy_root,
            seed=text_seed,
            expand=expand,
        )
        text = expand(routed, text_seed)
        rows.append(
            {
                "prefix": "",
                "body": text,
                "negative": recipe["negative"],
                "suffix": "",
                "positive": text,
                "text_seed": text_seed,
                "seed": seed_value(recipe["seed"], recipe["seed_mode"], index),
                "index": index,
                "debug": "",
            }
        )
    return rows


def prepare_batch(
    store: StudioStore,
    recipe: dict[str, Any],
    config: dict[str, Any],
    locked: dict[str, str] | None = None,
) -> list[dict[str, Any]]:
    if wildcard_v2_active(recipe):
        return _prepare_v2_batch(recipe, config)
    rows = []
    locked = dict(recipe.get("locked_values", {})) | (locked or {})
    first: dict[str, Any] | None = None
    for index in range(recipe["count"]):
        text_seed = seed_value(recipe["text_seed"], recipe["text_seed_mode"], index)
        if recipe["batch_mode"] == "same_text" and first is not None:
            expanded = dict(first)
        else:
            expanded = expand_fields(
                store, recipe, text_seed=text_seed, config=config, locked=locked
            )
            if first is None:
                first = expanded
                for name in FIELDS:
                    if recipe["locks"].get(name):
                        locked[name] = expanded[name]
        rows.append(
            {
                **expanded,
                "seed": seed_value(
                    recipe["seed"],
                    recipe["seed_mode"],
                    index,
                    2**32 if recipe["backend"] == "novelai" else 2**53,
                ),
                "index": index,
            }
        )
    return rows
