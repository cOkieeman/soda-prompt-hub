from __future__ import annotations

import io
import json
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from prompt_hub.api import create_app
from prompt_hub.database import PromptDatabase
from prompt_hub.importers import import_report
from prompt_hub.local_sources import NAI_RECIPE_SOURCES
from prompt_hub.media import resolve_media_path
from prompt_hub.nai_recipes import load_nai_catalog
from prompt_hub.source_sync import SourceSyncService

WHITEBOARD = "nai-whiteboard"
KOREAN = "nai-korean"


def write_rows(path, *rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "\n".join(json.dumps(row, ensure_ascii=False) for row in rows) + "\n",
        encoding="utf-8-sig",
    )


def whiteboard(**changes):
    return {
        "id": "W001",
        "file_name": "style-01.png",
        "clean_style_prompt": "1.2::artist:ink_cat::, graphite",
        "raw_prompt": "model, 1.2::artist:ink_cat::, graphite, solo",
        "negative_prompt": "glare",
        "source_model": "NovelAI Diffusion V5",
        "artists": ["artist:ink_cat"],
        "sampler": "k_euler_ancestral",
        "steps": 22,
        "scale": 5.9999999999999964,
        "noise_schedule": "karras",
        "is_low_step_style": True,
        **changes,
    }


def korean(**changes):
    return {
        "recipe_key": "recipe_1",
        "sample_id": "N00001",
        "sample_path": "samples/001.webp",
        "rank": 1,
        "artist_string": "1.1::artist:ink_cat::, 0.7::sun::",
        "character_artist_strings": [{"slot": 2, "artist_string": "1.5::Artist: autumn_moon::"}],
        "model_counts": {"V5": 18},
        "color_label_counts": {"低饱和": 4},
        **changes,
    }


@pytest.fixture
def collection(tmp_path):
    root = tmp_path / "资料"
    index = root / "00_整理索引"
    write_rows(index / "whiteboard_714_recipes.jsonl", whiteboard())
    write_rows(index / "artist_recipe_catalog.jsonl", korean())
    write_rows(
        index / "all_metadata_index.jsonl",
        {
            "id": "N00001",
            "path": "samples/001.webp",
            "model": "V5",
            "generation": {"steps": 24, "cfg": 4.5, "sampler": "k_euler"},
            "prompt": "unrelated subject details",
        },
    )
    for name in ("nested/任意目录/originals/style-01.png", "samples/001.webp", "other.png"):
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (600, 800), "white").save(path)
    return root


def test_no_config_no_index_no_network(settings, tmp_path, monkeypatch):
    git = Mock(side_effect=AssertionError("Do not download an optional local library"))
    monkeypatch.setattr("prompt_hub.source_sync._git", git)
    with TestClient(create_app(settings)) as client:
        status = client.get("/api/sources/available/sync-status").json()
        rows = {row["source_id"]: row for row in status}
        configured = client.get("/api/sources/sync-status").json()
        for source_id in NAI_RECIPE_SOURCES:
            assert rows[source_id]["local_only"]
            assert not rows[source_id]["path"]
            assert rows[source_id]["status"] == "missing"
            assert not any(item["source_id"] == source_id for item in configured)
            url = f"/api/sources/{source_id}"
            assert client.put(f"{url}/source-mode", json={"mode": "remote"}).status_code == 422
            response = client.put(f"{url}/local-mapping", json={"path": str(tmp_path)})
            assert response.status_code == 422
        assert client.post("/api/import").json()["sources"] == {}
    git.assert_not_called()


def test_local_sources_load_clean_text_and_indexed_media_only(settings, collection):
    before = {p: p.read_bytes() for p in collection.rglob("*") if p.is_file()}
    with TestClient(create_app(settings)) as client:
        for name, path in ((KOREAN, collection), (WHITEBOARD, collection / "00_整理索引")):
            url = f"/api/sources/{name}/local-mapping"
            assert client.put(url, json={"path": str(path)}).is_success
        assert not client.get("/api/sources").json()
        assert client.post("/api/import").json()["sources"] == {KOREAN: 1, WHITEBOARD: 1}
        for source_id in NAI_RECIPE_SOURCES:
            params = {"source_id": source_id, "has_visual": True}
            row = client.get("/api/search", params=params).json()["results"][0]
            assert row["kind"] == "style"
            assert row["model_family"] == "novelai"
            meta = row["metadata"]
            assert meta["is_low_step_style"] is (source_id == WHITEBOARD)
            if source_id == WHITEBOARD:
                assert row["content"] == whiteboard()["clean_style_prompt"]
                assert row["negative_content"] == "glare"
                assert meta["raw_prompt"] == whiteboard()["raw_prompt"]
                assert (meta["steps"], meta["noise_schedule"], meta["scale"]) == (22, "karras", 6)
            else:
                assert row["content"] == korean()["artist_string"]
                assert (meta["steps"], meta["sampler"], meta["scale"]) == (24, "k_euler", 4.5)
                assert meta["artists"] == ["ink_cat", "sun", "autumn_moon"]
                assert "unrelated subject details" not in str(meta)
            visual = row["visuals"][0]
            preview = client.get(visual["thumbnail_url"])
            assert preview.headers["content-type"] == "image/webp"
            with Image.open(io.BytesIO(preview.content)) as thumb:
                assert thumb.size == (288, 384)
            assert (
                client.get(visual["original_url"]).content
                == before[collection / meta["image_paths"][0]]
            )
            assert client.get(f"/media/{source_id}/original/other.png").status_code == 404
    assert before == {p: p.read_bytes() for p in collection.rglob("*") if p.is_file()}
    assert not list(settings.library_root.rglob("*.webp"))
    assert not list(settings.library_root.rglob("*.png"))


@pytest.mark.parametrize(
    ("steps", "low"), [(0, False), (None, False), (True, False), (22, True), (23, False)]
)
def test_low_step_flag_uses_actual_positive_step_count(tmp_path, steps, low):
    write_rows(
        tmp_path / "whiteboard_714_recipes.jsonl",
        whiteboard(steps=steps, artists=[], is_low_step_style=not low),
    )
    _, entries = load_nai_catalog(tmp_path, WHITEBOARD)
    assert entries[0].metadata is not None
    assert entries[0].metadata["is_low_step_style"] is low
    assert not entries[0].metadata["image_refs"]


def test_korean_character_only_recipe_and_unmatched_sample_remain_searchable(collection):
    index = collection / "00_整理索引"
    write_rows(index / "artist_recipe_catalog.jsonl", korean(artist_string="", sample_path="x.png"))
    _, entries = load_nai_catalog(index, KOREAN)
    assert entries[0].content == korean()["character_artist_strings"][0]["artist_string"]
    meta = entries[0].metadata
    assert meta is not None
    assert not meta["artist_string"]
    assert meta["character_artist_strings"][0]["slot"] == 2
    assert meta["steps"] is None
    assert not meta["is_low_step_style"]


@pytest.mark.parametrize("bad", ["duplicate", "broken", "wrong-id", "no-clean-text", "empty"])
def test_failed_refresh_preserves_existing_index_and_marks(settings, collection, bad):
    database = PromptDatabase(settings.database_path)
    service = SourceSyncService(settings, database)
    service.map_local_source(WHITEBOARD, collection)
    result = service.job({"source_ids": [WHITEBOARD], "clone_missing": True}, Mock())
    assert result["entry_counts"] == {WHITEBOARD: 1}
    database.save_mark(
        source_id=WHITEBOARD, external_id="W001", favorite=True, rating=5, note="archive"
    )
    path = collection / "00_整理索引/whiteboard_714_recipes.jsonl"
    if bad == "broken":
        path.write_text("{", encoding="utf-8")
    else:
        invalid = {
            "duplicate": [whiteboard(), whiteboard()],
            "wrong-id": [whiteboard(id="../escape")],
            "no-clean-text": [whiteboard(clean_style_prompt="")],
            "empty": [],
        }
        write_rows(path, *invalid[bad])
    assert import_report(settings, database, {WHITEBOARD})["failed"]
    assert database.search(favorites_only=True)[0]["user_note"] == "archive"
    path.unlink()
    assert (
        next(row for row in service.status() if row["source_id"] == WHITEBOARD)["status"]
        == "missing"
    )
    assert import_report(settings, database, {WHITEBOARD})["failed"]
    assert database.search(favorites_only=True)[0]["external_id"] == "W001"


def test_ignore_ambiguous_or_unsafe_media_paths(settings, collection, tmp_path):
    database = PromptDatabase(settings.database_path)
    service = SourceSyncService(settings, database)
    for source_id in NAI_RECIPE_SOURCES:
        service.map_local_source(source_id, collection)
    (tmp_path / "private.png").write_bytes(b"not available")
    (collection / "style-01.png").write_bytes(b"ambiguous")
    write_rows(
        collection / "00_整理索引/artist_recipe_catalog.jsonl", korean(sample_path="../private.png")
    )
    assert not import_report(settings, database)["failed"]
    assert not database.search(has_visual=True)
    assert resolve_media_path(settings, KOREAN, "original", "recipe_1.png") is None
    assert resolve_media_path(settings, WHITEBOARD, "original", "W001.png") is None
    assert resolve_media_path(settings, KOREAN, "thumbnail", "samples/001.webp") is None


def test_recipe_search_combines_sources_artists_steps_keywords_and_paging(settings, collection):
    index = collection / "00_整理索引"
    write_rows(
        index / "whiteboard_714_recipes.jsonl",
        whiteboard(),
        whiteboard(id="W002", steps=23, negative_prompt="artist:autumn_moon"),
        whiteboard(id="W003", artists=[], steps=None, clean_style_prompt="light wash"),
    )
    database = PromptDatabase(settings.database_path)
    service = SourceSyncService(settings, database)
    for source_id in NAI_RECIPE_SOURCES:
        service.map_local_source(source_id, collection)
    assert not import_report(settings, database)["failed"]
    assert database.search("低饱和", artist="Autumn moon")[0]["source_id"] == KOREAN
    assert database.search("wash", source_id=WHITEBOARD)[0]["external_id"] == "W003"
    assert not database.search(artist="autumn", source_id=WHITEBOARD)
    assert not database.search(artist="%")
    assert not database.search(artist="x' OR 1=1 --")
    with TestClient(create_app(settings)) as client:
        params = {"source_id": "nai-recipes", "artist": "Artist:INK CAT", "limit": 1}
        first = client.get("/api/search", params=params).json()
        assert first["total"] == 3
        assert first["results"][0]["external_id"] == "W001"
        second = client.get("/api/search", params={**params, "offset": 1}).json()
        assert second["results"][0]["external_id"] == "W002"
        params.update(query="graphite karras", low_step_only=True)
        page = client.get("/api/search", params=params).json()
        assert page["total"] == 1
        assert page["results"][0]["external_id"] == "W001"
        assert (
            client.get("/api/search", params={**params, "source_id": KOREAN}).json()["total"] == 0
        )
        assert client.get("/api/search", params={"artist": "x" * 201}).status_code == 422


def test_keyword_matching_merges_fts_and_recipe_metadata_without_duplicates(settings, collection):
    index = collection / "00_整理索引"
    write_rows(
        index / "whiteboard_714_recipes.jsonl",
        whiteboard(clean_style_prompt="V5, graphite"),
        whiteboard(id="W002", clean_style_prompt="plain"),
    )
    database = PromptDatabase(settings.database_path)
    service = SourceSyncService(settings, database)
    for source_id in NAI_RECIPE_SOURCES:
        service.map_local_source(source_id, collection)
    assert not import_report(settings, database)["failed"]
    results, total = database.search_page("V5")
    assert total == 3
    assert {row["external_id"] for row in results} == {"W001", "W002", "recipe_1"}
    assert database.search("N00001", source_id="nai-recipes")[0]["external_id"] == "recipe_1"


def test_recent_and_groups_preserve_legacy_marks_and_compose_before_paging(settings, collection):
    database = PromptDatabase(settings.database_path)
    service = SourceSyncService(settings, database)
    for source_id in NAI_RECIPE_SOURCES:
        service.map_local_source(source_id, collection)
    assert not import_report(settings, database)["failed"]
    white = {"source_id": WHITEBOARD, "external_id": "W001"}
    korean_key = {"source_id": KOREAN, "external_id": "recipe_1"}
    database.save_mark(**white, favorite=True, rating=4, note="keep")
    group = "冷调 ' 雪"
    with TestClient(create_app(settings)) as client:
        endpoint = "/api/nai-recipes/"
        assert client.get(endpoint + "groups").json() == [{"name": "", "count": 1}]
        assert database.search(nai_group="")[0]["external_id"] == "W001"
        assert client.put(endpoint + "group", json={**white, "group": " " + group}).json() == {
            "nai_group": group,
        }
        assert not database.search(nai_recent=True)
        for identity in (korean_key, white, korean_key):
            assert client.post(endpoint + "use", json=identity).is_success
        params = {"source_id": "nai-recipes", "nai_recent": True, "artist": "ink_cat", "limit": 1}
        first = client.get("/api/search", params=params).json()
        assert first["total"] == 2
        assert first["results"][0]["external_id"] == "recipe_1"
        assert not first["results"][0]["favorite"]
        params.update(query="graphite", nai_group=group, low_step_only=True)
        result = client.get("/api/search", params=params).json()["results"]
        assert len(result) == 1
        assert result[0]["nai_group"] == group
        assert result[0]["user_rating"] == 4
        assert result[0]["user_note"] == "keep"
        assert client.get(endpoint + "groups", params={"source_id": KOREAN}).json() == []
        assert client.get(endpoint + "groups").json() == [{"name": group, "count": 1}]
        assert not database.search(nai_group="%' OR 1=1 --")
        assert client.put(endpoint + "group", json={**white, "group": ""}).is_success
        assert not database.search(nai_group=group)
        assert database.search(nai_group="", nai_recent=True)


def test_recipe_activity_survives_rebuild_and_rejects_unavailable_or_unmarked(settings, collection):
    database = PromptDatabase(settings.database_path)
    SourceSyncService(settings, database).map_local_source(WHITEBOARD, collection)
    assert not import_report(settings, database)["failed"]
    white = {"source_id": WHITEBOARD, "external_id": "W001"}
    with TestClient(create_app(settings)) as client:
        endpoint = "/api/nai-recipes/"
        wrong = {**white, "source_id": "soda-wildcards"}
        assert client.post(endpoint + "use", json=wrong).status_code == 422
        for name in ("\n", "x" * 41):
            assert client.put(endpoint + "group", json={**white, "group": name}).status_code == 422
        assert client.put(endpoint + "group", json={**white, "group": "A"}).status_code == 409
        database.save_mark(**white, favorite=True, rating=None, note="")
        database.save_nai_activity(**white, group="A")
        database.save_nai_activity(**white)
        database.delete_source(WHITEBOARD)
        assert client.post(endpoint + "use", json=white).status_code == 404
        assert client.put(endpoint + "group", json={**white, "group": ""}).status_code == 404
        assert not database.search(nai_recent=True)
        assert not database.nai_groups("nai-recipes")
        assert not import_report(settings, database)["failed"]
        assert database.search(nai_recent=True, nai_group="A")[0]["external_id"] == "W001"
        database.save_mark(**white, favorite=False, rating=None, note="")
        assert not database.search(nai_group="A")
        assert database.search(nai_recent=True)[0]["nai_group"] == ""
        database.delete_entry(**white, purge_marks=True)
        assert not import_report(settings, database)["failed"]
        assert not database.search(nai_recent=True)
