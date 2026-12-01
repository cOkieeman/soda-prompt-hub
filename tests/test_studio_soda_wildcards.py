from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from prompt_hub.api import create_app
from prompt_hub.background_jobs import BackgroundJobRunner
from prompt_hub.studio_prompts import prepare_batch, soda_pool_catalogue, wildcard_v2_scene_pools
from prompt_hub.studio_store import StudioError, normalize_recipe


def put_pool(directory, name, lines):
    path = directory / f"{name}.txt"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(lines, encoding="utf-8-sig")


@pytest.fixture
def impact(tmp_path):
    directory = tmp_path / "custom_nodes" / "ComfyUI-Impact-Pack" / "wildcards"
    for family in ("anima", "krea2", "moss"):
        group = directory / f"soda_{family}"
        put_pool(group, "all_pure_2d", f"# bundle\n__soda_{family}/cinema_style/all__\n")
        put_pool(group, "cinema_style/all", f"# id | title\n{family} interior\n")
        put_pool(group, "cinema_style/all_21x9", f"Wide {family} vista.\n")
    put_pool(directory / "soda_anima", "future/new_line", "A new subline")
    put_pool(directory / "soda_moss", "cinema_style/solo_21x9", "Wide only.")
    put_pool(directory, "moss_lora_v2/anima/slots/layout_design", "Slot")
    put_pool(directory, "00_新母库快捷/alias", "__soda_anima/all_pure_2d__")
    return tmp_path


def soda_recipe(family="anima", **options):
    return normalize_recipe(
        {"wildcard_v2": {"enabled": True, "layout": "soda", "family": family, **options}}
    )


def test_discovers_files_for_each_family_without_impact_and_refreshes(
    settings, monkeypatch, impact
):
    monkeypatch.setattr(BackgroundJobRunner, "start", lambda _self: None)
    with TestClient(create_app(settings)) as client:
        assert client.put("/api/studio/settings", json={"comfy_root": str(impact)}).is_success
        url = "/api/studio/wildcard-v2/soda-pools"
        families = client.get(url).json()["families"]
        assert set(families) == {"anima", "krea2", "moss"}
        for pools in families.values():
            assert pools["all_pure_2d"] == {"flex": True, "wide": False}
            assert pools["cinema_style/all"] == {"flex": True, "wide": True}
        assert "future/new_line" in families["anima"]
        assert "future/new_line" not in families["krea2"]
        assert families["moss"]["cinema_style/solo"] == {"flex": False, "wide": True}
        custom = impact / "custom_nodes" / "ComfyUI-Impact-Pack" / "custom_wildcards"
        put_pool(custom, "soda_krea2/photobook_magazine/new_subline", "New subline.")
        updated = client.get(url).json()["families"]["krea2"]
        assert updated.keys() - families["krea2"].keys() == {"photobook_magazine/new_subline"}


@pytest.mark.parametrize(
    ("family", "separator"), [("anima", ", "), ("krea2", ". "), ("moss", ". ")]
)
@pytest.mark.parametrize("wide", [False, True])
def test_local_preview_expands_nested_pool_and_joins_fixed_prefixes(
    impact, family, separator, wide
):
    recipe = soda_recipe(
        family,
        soda_pool="cinema_style/all" if wide else "all_pure_2d",
        soda_wide=wide,
        soda_expansion="local",
        style_mode="fixed",
        style="@artist, ",
        character_mode="fixed",
        character="1gril.",
        tag_filters={"style": ["legacy filter"]},
    )
    row = prepare_batch(None, recipe, {"comfy_root": str(impact)})[0]
    text = f"Wide {family} vista." if wide else f"{family} interior"
    assert row["positive"] == row["body"] == separator.join(("@artist", "1gril", text))


def test_local_preview_and_impact_send_same_variant_through_studio(settings, monkeypatch, impact):
    requests = []

    def request(method, url, payload, **_kwargs):
        assert (method, url) == ("POST", "/impact/wildcards")
        data = json.loads(payload)
        requests.append(data)
        return {
            "text": data["text"].replace(
                "__soda_krea2/cinema_style/all_21x9__", "Wide krea2 vista."
            )
        }

    monkeypatch.setattr("prompt_hub.studio_prompts._request_v2_impact", request)
    monkeypatch.setattr(BackgroundJobRunner, "start", lambda _self: None)
    with TestClient(create_app(settings)) as client:
        assert client.put("/api/studio/settings", json={"comfy_root": str(impact)}).is_success
        project = client.post("/api/studio/projects", json={"target": "krea2"}).json()
        base = f"/api/studio/projects/{project['project_id']}"
        recipe = soda_recipe(
            "krea2",
            soda_pool="cinema_style/all",
            soda_wide=True,
            character_mode="fixed",
            character="A sailor",
        )
        recipe.update(text_seed=18, count=2)
        assert client.put(base, json={"studio": recipe}).is_success
        first = client.post(f"{base}/preview", json={}).json()["rows"]
        recipe["wildcard_v2"]["soda_expansion"] = "local"
        assert client.put(base, json={"studio": recipe}).is_success
        second = client.post(f"{base}/preview", json={}).json()["rows"]
    assert requests == [
        {"text": "A sailor. __soda_krea2/cinema_style/all_21x9__", "seed": seed}
        for seed in (18, 19)
    ]
    assert first == second
    assert first[0]["positive"] == "A sailor. Wide krea2 vista."


@pytest.mark.parametrize(
    ("family", "native", "wide"),
    [
        ("anima", (1024, 1536), (1472, 640)),
        ("krea2", (832, 1216), (1536, 704)),
        ("moss", (832, 1216), (1536, 704)),
    ],
)
def test_resolution_transitions_preserve_manual_sampler(family, native, wide):
    recipe = soda_recipe(family, soda_pool="cinema_style/all")
    assert (recipe["width"], recipe["height"]) == native
    options = {**recipe["wildcard_v2"], "soda_wide": True}
    switched = normalize_recipe({**recipe, "steps": 19, "wildcard_v2": options}, previous=recipe)
    assert (switched["width"], switched["height"]) == wide
    edited = normalize_recipe({**switched, "width": 1408}, previous=switched)
    assert edited["width"] == 1408
    restored = normalize_recipe({**edited, "wildcard_v2": recipe["wildcard_v2"]}, previous=edited)
    assert (restored["width"], restored["height"]) == native
    assert restored["steps"] == 19


@pytest.mark.parametrize("key", ["../other", "/absolute", "a\\b", "cinema/*", "pool__injected"])
def test_rejects_invalid_key(key):
    with pytest.raises(StudioError, match="Soda-Wildcards"):
        soda_recipe(soda_pool=key)


def test_missing_variant_and_nested_pool_report_errors(impact):
    with pytest.raises(StudioError, match="all_pure_2d_21x9"):
        prepare_batch(None, soda_recipe(soda_wide=True), {"comfy_root": str(impact)})
    directory = impact / "custom_nodes" / "ComfyUI-Impact-Pack" / "wildcards" / "soda_anima"
    put_pool(directory, "broken", "__soda_anima/missing__")
    with pytest.raises(StudioError, match="soda_anima/missing"):
        prepare_batch(
            None,
            soda_recipe(soda_pool="broken", soda_expansion="local"),
            {"comfy_root": str(impact)},
        )


def test_legacy_mode_uses_original_pools_and_soda_is_excluded_from_slots(monkeypatch):
    slot = "__moss_lora_v2/anima/slots/layout_design__"
    soda = "__soda_anima/cinema_style/all__"
    assert wildcard_v2_scene_pools([slot, soda, "__00_新母库快捷/alias__"]) == [slot]
    monkeypatch.setattr("prompt_hub.studio_prompts._expand_v2", lambda text, _seed: text)
    legacy = normalize_recipe({"wildcard_v2": {"enabled": True}})
    assert "__moss_lora_v2/anima/random_girl__" in prepare_batch(None, legacy, {})[0]["positive"]
    independent = normalize_recipe(
        {"wildcard_v2": {"enabled": True, "layout": "independent", "scene_light_pool": soda}}
    )
    with pytest.raises(StudioError, match="整句詞池"):
        prepare_batch(None, independent, {})


@pytest.mark.parametrize("expansion", ["local", "impact"])
def test_workflow_style_pool_resolves_before_prefix_join(impact, monkeypatch, expansion):
    directory = impact / "custom_nodes" / "ComfyUI-Impact-Pack" / "wildcards"
    put_pool(directory, "styles/print", "# art style\nEtched in ink.\n")
    style = "__styles/print__"
    scene = "__soda_krea2/all_pure_2d__"

    def expand(text, seed):
        assert seed == 1
        return text.replace(style, "Etched in ink.").replace(scene, "krea2 interior")

    monkeypatch.setattr("prompt_hub.studio_prompts._expand_v2", expand)
    config = {"comfy_root": str(impact), "wildcard_v2_workflow_style": style}
    recipe = soda_recipe("krea2", style_mode="preset", soda_expansion=expansion)
    assert prepare_batch(None, recipe, config)[0]["positive"] == "Etched in ink. krea2 interior"


@pytest.mark.parametrize("alias", ["__new_line__", "__*/new_line__", "__soda_*/future/*__"])
def test_new_whole_pool_cannot_enter_legacy_slot_or_workflow_style_via_alias(impact, alias):
    scene = "__soda_anima/future/new_line__"
    assert not wildcard_v2_scene_pools([scene, alias])
    config = {"comfy_root": str(impact), "wildcard_v2_workflow_style": alias}
    legacy = normalize_recipe(
        {"wildcard_v2": {"enabled": True, "layout": "independent", "scene_light_pool": alias}}
    )
    for recipe in (legacy, soda_recipe(style_mode="preset")):
        with pytest.raises(StudioError, match="整句詞池"):
            prepare_batch(None, recipe, config)


def test_local_seeded_choices_match_impact_order_and_canonical_pool_names(impact):
    directory = impact / "custom_nodes" / "ComfyUI-Impact-Pack" / "wildcards"
    put_pool(directory, "soda_anima/future/Night Screen", "0::unused\n2::Small moon\n")
    put_pool(directory, "soda_anima/moon", r"__SODA_ANIMA\FUTURE\NIGHT-SCREEN__")
    assert "future/night-screen" in soda_pool_catalogue(str(impact))["anima"]
    recipe = soda_recipe(soda_pool="moon", soda_expansion="local", style_mode="preset")
    recipe.update(text_seed=1, count=2)
    config = {
        "comfy_root": str(impact),
        "wildcard_v2_workflow_style": "{0::__styles/uninstalled__|1::{ink}}",
    }
    assert [row["positive"] for row in prepare_batch(None, recipe, config)] == [
        "ink, Small moon",
        "ink, Small moon",
    ]


@pytest.mark.parametrize(
    ("style", "expected"),
    [
        ("{2$$, $$red|green|blue}", "green, blue"),
        ("{2$$__styles/print__}", "green blue"),
        ("__PRINT__", "green"),
        ("2#__styles/print__", "green|blue"),
        (r"\{red|green\}", r"\{red|green\}"),
    ],
)
def test_dynamic_style_supports_impact_choices_and_nested_txt(impact, style, expected):
    directory = impact / "custom_nodes" / "ComfyUI-Impact-Pack" / "wildcards"
    put_pool(directory, "styles/print", "red\ngreen\nblue\n")
    config = {"comfy_root": str(impact), "wildcard_v2_workflow_style": style}
    recipe = soda_recipe("krea2", soda_expansion="local", style_mode="preset")
    assert prepare_batch(None, recipe, config)[0]["positive"] == f"{expected}. krea2 interior"


def test_shortcut_alias_cannot_supply_a_whole_pool_as_a_style(impact):
    config = {"comfy_root": str(impact), "wildcard_v2_workflow_style": "__*/alias__"}
    with pytest.raises(StudioError, match="整句詞池"):
        prepare_batch(None, soda_recipe(soda_expansion="local", style_mode="preset"), config)


@pytest.mark.parametrize(("limit", "winner"), [(50, "custom"), (0, "bundled")])
def test_duplicate_txt_respects_impact_cache_mode(impact, limit, winner):
    pack = impact / "custom_nodes" / "ComfyUI-Impact-Pack"
    (pack / "impact-pack.ini").write_text(
        f"[default]\nwildcard_cache_limit_mb = {limit}", encoding="utf-8"
    )
    for directory, label in (("wildcards", "bundled"), ("custom_wildcards", "custom")):
        put_pool(pack / directory, "soda_anima/same", f"{label} body")
        put_pool(pack / directory, "styles/print", f"{label} prefix")
    config = {"comfy_root": str(impact), "wildcard_v2_workflow_style": "__styles/print__"}
    recipe = soda_recipe(soda_pool="same", soda_expansion="local", style_mode="preset")
    assert prepare_batch(None, recipe, config)[0]["positive"] == f"{winner} prefix, {winner} body"


def test_wide_resolution_follows_family_across_deactivation_and_legacy_layouts():
    wide = soda_recipe(soda_pool="cinema_style/all", soda_wide=True)
    for changes, size in (
        ({"family": "krea2"}, (1536, 704)),
        ({"enabled": False}, (1536, 704)),
        ({"enabled": True, "soda_wide": False}, (832, 1216)),
        ({"soda_wide": True}, (1536, 704)),
        ({"family": "anima", "layout": "bundled"}, (1024, 1536)),
        ({"layout": "soda"}, (1472, 640)),
        ({"layout": "independent"}, (1024, 1536)),
    ):
        wide = normalize_recipe(
            {**wide, "wildcard_v2": wide["wildcard_v2"] | changes}, previous=wide
        )
        assert (wide["width"], wide["height"]) == size
