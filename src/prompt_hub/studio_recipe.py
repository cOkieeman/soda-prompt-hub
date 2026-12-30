"""Studio recipe defaults, compatibility migrations and validation."""

from __future__ import annotations

import re
from typing import Any

FIELDS = ("prefix", "body", "negative", "suffix")
MAX_CFG = 30
MAX_EDITOR_ROWS = 200
MAX_NAI_CHARACTERS = 6
MAX_OUTPAINT_EDGE = 2048
MAX_WILDCARD_CHARS = 500000
MAX_WILDCARD_NAME_CHARS = 180
MAX_WILDCARD_V2_SLOT_CHARS = 4000
WILDCARD_V2_FAMILIES = ("anima", "moss", "krea2")
WILDCARD_V2_WIDE_RESOLUTIONS = {
    "anima": {"width": 1472, "height": 640},
    "krea2": {"width": 1536, "height": 704},
    "moss": {"width": 1536, "height": 704},
}
WILDCARD_V2_SAMPLING_PRESETS: dict[str, dict[str, int | float | str]] = {
    "anima": {
        "width": 1024,
        "height": 1536,
        "steps": 12,
        "cfg": 1.0,
        "negative": (
            "lowres, blurry, bad anatomy, extra fingers, extra limbs, deformed, watermark, "
            "signature, text, logo, loli, child, kid"
        ),
    },
    "moss": {
        "width": 832,
        "height": 1216,
        "steps": 25,
        "cfg": 2.5,
        "negative": (
            "worst quality, low quality, blurry, jpeg artifacts, overexposed, "
            "blown-out highlights, blinding glare, harsh white specular patches, "
            "washed out, bad anatomy, bad hands, "
            "deformed hands, fused fingers, extra fingers, missing fingers, extra limbs, "
            "deformed, text, watermark, signature"
        ),
    },
    "krea2": {"width": 832, "height": 1216, "steps": 10, "cfg": 1.0, "negative": ""},
}
WILDCARD_V2_SAMPLING_FIELDS = ("width", "height", "steps", "cfg", "negative")
WILDCARD_V2_SCENE_PRESETS = ("design", "world")
WILDCARD_V2_TAG_CATEGORIES = ("style", "line", "clothing")
WILDCARD_V2_SLOT_MODES = {
    "layout": ("random", "fixed", "none"),
    "style": ("none", "preset", "fixed", "wildcard"),
    "character": ("random", "fixed", "none"),
    "outfit": ("random", "fixed", "none"),
    "action": ("random", "fixed", "none"),
    "scene_light": ("random", "fixed", "none"),
    "test_lighting": ("none", "random", "fixed"),
    "lighting": ("random", "fixed", "none"),
}


class StudioError(ValueError):
    pass


def wildcard_v2_slot_text_field(slot: str) -> str:
    return "layout_text" if slot == "layout" else slot


def wildcard_v2_defaults() -> dict[str, Any]:
    options: dict[str, Any] = {
        "enabled": False,
        "family": "anima",
        "layout": "bundled",
        "soda_pool": "all_pure_2d",
        "soda_wide": False,
        "soda_expansion": "impact",
        "scene_preset": "design",
        "tag_filters": {category: [] for category in WILDCARD_V2_TAG_CATEGORIES},
    }
    for slot, modes in WILDCARD_V2_SLOT_MODES.items():
        options[wildcard_v2_slot_text_field(slot)] = ""
        options[f"{slot}_mode"] = modes[0]
        options[f"{slot}_pool"] = ""
    return options


def wildcard_v2_active(recipe: dict[str, Any]) -> bool:
    return (
        recipe.get("backend") == "comfyui"
        and recipe.get("text_mode") == "wildcard"
        and bool(recipe.get("wildcard_v2", {}).get("enabled"))
    )


def _migrate_v2_independent_slots(
    options: dict[str, Any],
    source: dict[str, Any],
) -> None:
    if options["layout"] != "independent":
        return
    if not {"scene_light", "scene_light_mode", "scene_light_pool"} & source.keys():
        options["scene_light"] = source.get("scene", "")
        options["scene_light_mode"] = source.get("scene_mode", "random")
        options["scene_light_pool"] = source.get("scene_pool", "")
    if not {"test_lighting", "test_lighting_mode", "test_lighting_pool"} & source.keys() and (
        options["lighting_mode"] == "fixed"
        or (options["lighting_mode"] == "random" and options["lighting_pool"])
    ):
        options["test_lighting"] = options["lighting"]
        options["test_lighting_mode"] = options["lighting_mode"]
        options["test_lighting_pool"] = options["lighting_pool"]


def _normalize_v2_tag_filters(value: object) -> dict[str, list[str]]:
    msg = "Wildcard V2 標籤篩選格式有誤"
    if not isinstance(value, dict):
        raise StudioError(msg)
    filters = {}
    for category in WILDCARD_V2_TAG_CATEGORIES:
        tags = value.get(category, [])
        if not isinstance(tags, list) or any(not isinstance(tag, str) for tag in tags):
            raise StudioError(msg)
        filters[category] = list(dict.fromkeys(tag.strip() for tag in tags if tag.strip()))
    return filters


def valid_soda_pool_key(key: object) -> bool:
    return (
        isinstance(key, str)
        and len(key) <= MAX_WILDCARD_NAME_CHARS
        and re.fullmatch(r"[\w+-][\w.+-]*(/[\w+-][\w.+-]*)*", key) is not None
        and "__" not in key
        and not key.endswith("_21x9")
    )


def _normalize_wildcard_v2(value: object) -> dict[str, Any]:
    msg = "Wildcard V2 槽位設定有誤"
    if not isinstance(value, dict):
        raise StudioError(msg)
    normalized = wildcard_v2_defaults()
    normalized.update({key: value[key] for key in normalized.keys() & value.keys()})
    _migrate_v2_independent_slots(normalized, value)
    if "style_pool" not in value and normalized["style_mode"] == "wildcard":
        normalized["style_pool"] = normalized["style"]
        normalized["style"] = ""
    if (
        not isinstance(normalized["enabled"], bool)
        or normalized["family"] not in WILDCARD_V2_FAMILIES
        or normalized["layout"] not in ("bundled", "independent", "soda")
        or normalized["scene_preset"] not in WILDCARD_V2_SCENE_PRESETS
        or any(
            normalized[f"{slot}_mode"] not in modes
            for slot, modes in WILDCARD_V2_SLOT_MODES.items()
        )
        or any(
            not isinstance(normalized[field], str)
            or len(normalized[field]) > MAX_WILDCARD_V2_SLOT_CHARS
            for slot in WILDCARD_V2_SLOT_MODES
            for field in (wildcard_v2_slot_text_field(slot), f"{slot}_pool")
        )
    ):
        raise StudioError(msg)
    if (
        not valid_soda_pool_key(normalized["soda_pool"])
        or not isinstance(normalized["soda_wide"], bool)
        or normalized["soda_expansion"] not in ("impact", "local")
    ):
        msg = "Soda-Wildcards 詞池或展開方式有誤"
        raise StudioError(msg)
    normalized["tag_filters"] = _normalize_v2_tag_filters(normalized["tag_filters"])
    return normalized


def recipe_defaults() -> dict[str, Any]:
    return {
        "prefix": "",
        "body": "",
        "negative": "",
        "suffix": "",
        "locks": {},
        "locked_values": {},
        "prefix_rows": [],
        "backend": "comfyui",
        "provider_id": "",
        "workflow_id": "",
        "comfy_output_node": "",
        "comfy_url": "http://127.0.0.1:8190",
        "model": "",
        "loras": [],
        "width": 832,
        "height": 1216,
        "steps": 25,
        "cfg": 4.0,
        "seed": 1,
        "text_seed": 1,
        "seed_mode": "increment",
        "text_seed_mode": "increment",
        "text_mode": "wildcard",
        "wildcard_v2": wildcard_v2_defaults(),
        "batch_mode": "new_text",
        "count": 1,
        "bindings": {},
        "overrides": {},
        "branches": {},
        "reference_bindings": {},
        "trigger": "",
        "reference_modes": {},
        "novelai_mode": "vibe",
        "strength": 0.6,
        "noise": 0,
        "reference_strength": 0.6,
        "reference_information": 1.0,
        "characters": [],
        "character_position_mode": "ai",
        "sampler": "k_euler_ancestral",
        "noise_schedule": "karras",
        "cfg_rescale": 0.0,
        "smea": False,
        "smea_dyn": False,
        "decrisp": False,
        "variety": False,
        "outpaint": {"left": 0, "top": 0, "right": 0, "bottom": 0},
        "raffle": {
            "use_general": True,
            "use_questionable": False,
            "use_sensitive": False,
            "use_explicit": False,
            "taglists_must_include": "",
            "filter_out_tags": "",
            "exclude_taglists_containing": "",
            "exclude_tag_categories": "artist, character_name, copyright, meta",
        },
    }


def _soda_wide(recipe: dict[str, Any]) -> bool:
    options = recipe["wildcard_v2"]
    return options["layout"] == "soda" and options["soda_wide"]


def _sync_soda_dimensions(
    recipe: dict[str, Any],
    values: dict[str, Any],
    previous: dict[str, Any] | None,
    preset: dict[str, int | float | str],
) -> None:
    if previous is None or _soda_wide(recipe) == _soda_wide(previous):
        return
    for name in ("width", "height"):
        if name not in values or values[name] == previous[name]:
            recipe[name] = preset[name]


def _sync_wildcard_v2_sampling(
    recipe: dict[str, Any],
    values: dict[str, Any],
    previous: dict[str, Any] | None,
    *,
    migrate_sampling: bool,
) -> None:
    if not wildcard_v2_active(recipe):
        recipe.pop("wildcard_v2_sampling_family", None)
        return

    family = recipe["wildcard_v2"]["family"]
    preset = WILDCARD_V2_SAMPLING_PRESETS[family]
    if _soda_wide(recipe):
        preset = preset | WILDCARD_V2_WIDE_RESOLUTIONS[family]
    # The editor marks the preset it applied so edits made before autosave are kept.
    matched_preset = values.get("wildcard_v2_sampling_family") == family
    same_family = (
        previous is not None
        and wildcard_v2_active(previous)
        and previous["wildcard_v2"]["family"] == family
    )
    inherited = set()
    if not matched_preset:
        if previous is not None and not same_family:
            inherited.update(name for name in preset if values.get(name) == previous[name])
        legacy_defaults = recipe_defaults()
        legacy_sampler = (migrate_sampling or not same_family) and (
            values.get("steps"),
            values.get("cfg"),
        ) == (legacy_defaults["steps"], legacy_defaults["cfg"])
        if legacy_sampler:
            inherited.update(("steps", "cfg"))
            if (recipe["width"], recipe["height"]) in (
                (legacy_defaults["width"], legacy_defaults["height"]),
                (512, 768),
            ):
                inherited.update(("width", "height"))
        if (migrate_sampling or legacy_sampler) and recipe["negative"] == "":
            inherited.add("negative")

    for name, default in preset.items():
        if name in inherited or name not in values:
            recipe[name] = previous[name] if previous is not None and same_family else default
    _sync_soda_dimensions(recipe, values, previous if same_family else None, preset)
    recipe["wildcard_v2_sampling_family"] = family


def normalize_recipe(
    values: dict[str, Any],
    *,
    previous: dict[str, Any] | None = None,
    migrate_sampling: bool = False,
) -> dict[str, Any]:
    if not isinstance(values, dict):
        msg = "生圖設定需要 JSON 物件"
        raise StudioError(msg)
    recipe: dict[str, Any] = {**recipe_defaults(), **values}
    recipe["wildcard_v2"] = _normalize_wildcard_v2(recipe["wildcard_v2"])
    _sync_wildcard_v2_sampling(recipe, values, previous, migrate_sampling=migrate_sampling)
    if "character_position_mode" not in values and values.get("characters"):
        recipe["character_position_mode"] = "custom"
    if recipe["character_position_mode"] not in ("ai", "custom"):
        msg = "角色位置模式有誤"
        raise StudioError(msg)
    _normalize_editor(recipe)
    _validate_characters(recipe)
    _normalize_loras(recipe)
    _normalize_sampling(recipe)
    _validate_batch_modes(recipe)
    _validate_reference_settings(recipe)
    return recipe


def _normalize_editor(recipe: dict[str, Any]) -> None:
    for name in FIELDS:
        recipe[name] = str(recipe[name])[:32000]
    if not isinstance(recipe["comfy_output_node"], str):
        msg = "請選擇有效的成圖節點"
        raise StudioError(msg)
    for name in (
        "locks",
        "locked_values",
        "bindings",
        "overrides",
        "branches",
        "reference_bindings",
        "reference_modes",
        "raffle",
    ):
        if not isinstance(recipe[name], dict):
            msg = f"{name} 設定格式有誤"
            raise StudioError(msg)
    rows = recipe["prefix_rows"]
    if (
        not isinstance(rows, list)
        or len(rows) > MAX_EDITOR_ROWS
        or any(
            not isinstance(row, dict) or not isinstance(row.get("text", ""), str) for row in rows
        )
    ):
        msg = "前綴分行格式有誤"
        raise StudioError(msg)
    if any(
        not isinstance(value, (str, list))
        or (isinstance(value, list) and any(not isinstance(key, str) for key in value))
        for value in recipe["bindings"].values()
    ):
        msg = "工作流欄位對應格式有誤"
        raise StudioError(msg)
    if any(
        name not in FIELDS or not isinstance(value, str)
        for name, value in recipe["locked_values"].items()
    ):
        msg = "鎖定結果格式有誤"
        raise StudioError(msg)


def _validate_characters(recipe: dict[str, Any]) -> None:
    if recipe["novelai_mode"] not in {"vibe", "precise", "mixed", "img2img", "infill", "outpaint"}:
        msg = "NovelAI 參考方式有誤"
        raise StudioError(msg)
    if not isinstance(recipe["characters"], list) or len(recipe["characters"]) > MAX_NAI_CHARACTERS:
        msg = "角色提示需要為至多六組的列表"
        raise StudioError(msg)
    for character in recipe["characters"]:
        if not isinstance(character, dict) or not isinstance(character.get("prompt", ""), str):
            msg = "角色提示格式有誤"
            raise StudioError(msg)
        if not isinstance(character.get("negative", ""), str):
            msg = "角色負面提示格式有誤"
            raise StudioError(msg)
        for axis in ("x", "y"):
            if (
                not isinstance(character.get(axis, 0.5), (int, float))
                or not 0 <= character.get(axis, 0.5) <= 1
            ):
                msg = "角色座標需要介於 0 和 1"
                raise StudioError(msg)


def _normalize_loras(recipe: dict[str, Any]) -> None:
    raw_loras = recipe.get("loras", [])
    if not isinstance(raw_loras, list):
        msg = "附加 LoRA 格式有誤"
        raise StudioError(msg)
    normalized_loras: list[dict[str, Any]] = []
    for item in raw_loras:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name", "")).strip()[:300]
        rel = str(item.get("relative_path", "")).strip()[:600]
        if not name and not rel:
            continue
        try:
            strength = max(-2.0, min(2.0, float(item.get("strength", 0.8))))
        except (TypeError, ValueError):
            strength = 0.8
        try:
            clip_strength = max(-2.0, min(2.0, float(item.get("clip_strength", strength))))
        except (TypeError, ValueError):
            clip_strength = strength
        raw_triggers = item.get("trigger_words", [])
        triggers = (
            [str(t).strip()[:1200] for t in raw_triggers if str(t).strip()]
            if isinstance(raw_triggers, list)
            else []
        )
        raw_groups = item.get("trigger_groups", triggers)
        trigger_groups = (
            [str(t).strip()[:1200] for t in raw_groups if str(t).strip()]
            if isinstance(raw_groups, list)
            else list(triggers)
        )
        raw_active = item.get("active_triggers", trigger_groups)
        active = (
            [str(t).strip()[:1200] for t in raw_active if str(t).strip()]
            if isinstance(raw_active, list)
            else list(trigger_groups)
        )
        normalized_loras.append(
            {
                "lora_id": str(item.get("lora_id", "")).strip()[:160],
                "name": name or rel,
                "relative_path": rel or name,
                "strength": round(strength, 3),
                "clip_strength": round(clip_strength, 3),
                "enabled": item.get("enabled", True) is not False,
                "preview_url": str(item.get("preview_url", "")).strip()[:600],
                "group_mode": item.get("group_mode", True) is not False,
                "trigger_groups": trigger_groups,
                "trigger_words": triggers,
                "active_triggers": active,
            }
        )
    recipe["loras"] = normalized_loras


def _normalize_sampling(recipe: dict[str, Any]) -> None:
    for name in ("strength", "noise", "reference_strength", "reference_information", "cfg_rescale"):
        try:
            recipe[name] = float(recipe[name])
        except (ValueError, TypeError) as error:
            msg = "參考強度需要數字"
            raise StudioError(msg) from error
        if not 0 <= recipe[name] <= 1:
            msg = "參考強度需要介於 0 和 1"
            raise StudioError(msg)
    if recipe["backend"] not in {"comfyui", "openai", "novelai"}:
        msg = "請選擇可用的生圖後端"
        raise StudioError(msg)
    for name, lower, upper in (
        ("width", 64, 4096),
        ("height", 64, 4096),
        ("steps", 1, 200),
        ("count", 1, 200),
        ("seed", 0, 2**53 - 1),
        ("text_seed", 0, 2**53 - 1),
    ):
        try:
            recipe[name] = int(recipe[name])
        except (TypeError, ValueError) as error:
            msg = f"{name} 需要整數"
            raise StudioError(msg) from error
        if not lower <= recipe[name] <= upper:
            msg = f"{name} 超出可用範圍"
            raise StudioError(msg)
    try:
        recipe["cfg"] = float(recipe["cfg"])
    except (TypeError, ValueError) as error:
        msg = "CFG 需要數字"
        raise StudioError(msg) from error
    if not 0 <= recipe["cfg"] <= MAX_CFG:
        msg = "CFG 需要介於 0 和 30"
        raise StudioError(msg)


def _validate_batch_modes(recipe: dict[str, Any]) -> None:
    for name in ("seed_mode", "text_seed_mode"):
        if recipe[name] not in {"fixed", "increment", "random"}:
            msg = "種子方式有誤"
            raise StudioError(msg)
    if recipe["batch_mode"] not in {"new_text", "same_text"}:
        msg = "批次方式有誤"
        raise StudioError(msg)
    if recipe["text_mode"] not in {"manual", "wildcard", "raffle"}:
        msg = "抽詞方式有誤"
        raise StudioError(msg)


def _validate_reference_settings(recipe: dict[str, Any]) -> None:
    if not isinstance(recipe["outpaint"], dict):
        msg = "擴圖設定有誤"
        raise StudioError(msg)
    for name in ("left", "top", "right", "bottom"):
        value = recipe["outpaint"].get(name, 0)
        if not isinstance(value, int) or not 0 <= value <= MAX_OUTPAINT_EDGE or value % 64:
            msg = "擴圖邊距需要為 0 至 2048 的 64 倍數"
            raise StudioError(msg)
    for option in recipe["reference_modes"].values():
        if not isinstance(option, dict) or option.get("mode", "vibe") not in {"vibe", "precise"}:
            msg = "逐圖參考設定有誤"
            raise StudioError(msg)
        for name in ("strength", "information", "fidelity"):
            if (
                not isinstance(option.get(name, 1), (int, float))
                or not 0 <= option.get(name, 1) <= 1
            ):
                msg = "逐圖參考強度需要介於 0 和 1"
                raise StudioError(msg)
