import json

import pytest

from prompt_hub import studio_prompts as prompts
from prompt_hub.studio_prompts import _expand_v2
from prompt_hub.studio_store import StudioError, normalize_recipe


@pytest.fixture
def owned(tmp_path, monkeypatch):
    index = tmp_path / "index.json"
    relative = "versions/" + "a" * 20
    root = tmp_path / relative
    index.write_text(json.dumps({"schema": 1, "root": relative}), encoding="utf-8")
    monkeypatch.setenv("SODA_WILDCARD_INDEX", str(index))
    monkeypatch.setattr(prompts, "_request_v2_impact", lambda *_a, **_kw: pytest.fail("network"))
    for name, text in {
        "soda_moss/all_pure_2d": "__soda/nl/test__",
        "soda/nl/test": "dawn\nrain",
        "moss_lora_v2/nl/random_girl": "__soda/nl/test__",
    }.items():
        path = root / (name + ".txt")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return index


@pytest.mark.usefixtures("owned")
def test_owned_discovery_legacy_and_soda():
    assert len(prompts.list_wildcard_v2_pools()) == 3
    assert "all_pure_2d" in prompts.soda_pool_catalogue("")["moss"]
    ref = "__moss_lora_v2/nl/random_girl__"
    expected = _expand_v2(ref, 42)
    assert expected in {"dawn", "rain"}
    assert _expand_v2(ref, 42) == expected
    recipe = normalize_recipe(
        {
            "wildcard_v2": {
                "enabled": True,
                "family": "moss",
                "layout": "soda",
                "soda_pool": "all_pure_2d",
            }
        }
    )
    assert prompts.prepare_batch(None, recipe, {})[0]["body"] in {"dawn", "rain"}
    with pytest.raises(StudioError):
        _expand_v2("__missing__", 42)


def test_owned_invalid_index_does_not_fall_back(owned):
    owned.write_text('{"schema":1,"root":"../other"}', encoding="utf-8")
    with pytest.raises(StudioError):
        prompts.list_wildcard_v2_pools()
