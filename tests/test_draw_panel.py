import json

import pytest
from fastapi.testclient import TestClient

from prompt_hub.api import create_app
from prompt_hub.background_jobs import BackgroundJobRunner

BASE = "/api/studio/draw-panel"


@pytest.fixture
def local(settings, tmp_path, monkeypatch):
    monkeypatch.setattr(BackgroundJobRunner, "start", lambda _self: None)
    monkeypatch.setattr(
        "prompt_hub.studio_prompts.urlopen", lambda *_a, **_kw: pytest.fail("network")
    )
    index = tmp_path / "index.json"
    root = "versions/" + "a" * 20
    index.write_text(json.dumps({"schema": 1, "root": root}), encoding="utf8")
    monkeypatch.setenv("SODA_WILDCARD_INDEX", str(index))
    monkeypatch.setenv("SODA_POSE_ROOT", str(tmp_path))
    for key, value in [("soda/test", "one\ntwo"), ("moss_lora_v2/old", "__soda/test__")]:
        file = tmp_path / root / (key + ".txt")
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(value, encoding="utf8")
    with TestClient(create_app(settings), client=("127.0.0.1", 50000)) as client:
        yield client


def test_preview(local):
    assert "moss_lora_v2/old" in local.get(BASE + "/pools").json()["keys"]
    values = {"parts": ["", "__moss_lora_v2/old__", "fixed", ""], "seed": 42}
    result = local.post(BASE + "/preview", json=values)
    assert result.status_code == 200, result.text
    pieces = result.json()["pieces"]
    assert pieces[1] in {"one", "two"}
    assert pieces == ["", pieces[1], "fixed", ""]
    assert result.json() == local.post(BASE + "/preview", json=values).json()
    for patch in (
        {"seed": True},
        {"parts": []},
        {"parts": ["__no/such__"]},
        {"raffle": {"use_general": False}},
    ):
        assert 400 <= local.post(BASE + "/preview", json={**values, **patch}).status_code < 500


def test_local_catalog(local, tmp_path):
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets/a.jpg").write_bytes(b"thumb")
    (tmp_path / "other.png").write_bytes(b"outside")
    (tmp_path / "data").mkdir()
    item = {
        "id": "pose_001_front",
        "name": "A",
        "category": "B",
        "series": "C",
        "thumbnail": "assets/a.jpg",
        "image": "other.png",
    }
    (tmp_path / "data/catalog.json").write_text(json.dumps({"items": [item]}), encoding="utf8")
    route = BASE + "/poses"
    assert local.get(route).json() == [
        {"id": "pose_001", "angles": ["front"], "name": "A", "category": "B", "series": "C"}
    ]
    assert local.get(route, headers={"sec-fetch-site": "cross-site"}).status_code == 403
    assert local.get(route + "/pose_001_front").content == b"thumb"
    assert local.get(route + "/pose_001_front?full=true").status_code == 404
    assert local.get(route + "/pose_001_missing").status_code == 404
