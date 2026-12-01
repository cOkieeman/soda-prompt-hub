from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from prompt_hub.api import create_app
from prompt_hub.database import EntryInput, PromptDatabase
from prompt_hub.importers import discover_sources, import_report
from prompt_hub.local_sources import SODA_WILDCARDS_CATALOG, SODA_WILDCARDS_ID
from prompt_hub.media import resolve_media_path
from prompt_hub.soda_wildcards import load_soda_catalog
from prompt_hub.source_sync import SourceSyncService


def catalog_entry(entry_id, **changes):
    return {
        "id": entry_id,
        "title_zh": "屋檐下的雨",
        "title_en": "Rain on the Eaves",
        "line": "cinema_style",
        "subline": "narrative_stills",
        "aspect_hint": "wide_21x9",
        "verify_criteria": "伞面要落满雨滴",
        "compiled": {
            family: {"flex": f"{family} rainy eaves", "wide_21x9": f"{family} panorama"}
            for family in ("krea2", "anima", "moss")
        },
        **changes,
    }


def write_catalog(root, entries):
    path = root / SODA_WILDCARDS_CATALOG
    path.parent.mkdir(parents=True, exist_ok=True)
    catalog = {
        "line_labels": {"cinema_style": "电影构图"},
        "subline_labels": {"narrative_stills": "叙事剧照"},
        "entries": entries,
    }
    path.write_text(json.dumps(catalog, ensure_ascii=False), encoding="utf-8")


def write_preview(root, family, entry_id):
    path = root / "previews" / family / f"{entry_id}.webp"
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (6, 7), "blue").save(path)
    return path


@pytest.fixture
def catalog(tmp_path):
    root = tmp_path / "只读来源" / "Soda-Wildcards"
    write_catalog(root, [catalog_entry("cs_001")])
    for family in ("krea2", "anima"):
        write_preview(root, family, "cs_001")
    return root


def test_local_mapping_search_and_preview_urls(settings, catalog, monkeypatch):
    git = Mock(side_effect=AssertionError("A local catalog must never invoke Git"))
    monkeypatch.setattr("prompt_hub.source_sync._git", git)
    monkeypatch.setattr("prompt_hub.importers._git_commit", git)
    before = {p.relative_to(catalog): p.read_bytes() for p in catalog.rglob("*") if p.is_file()}
    with TestClient(create_app(settings)) as client:
        status = client.get("/api/sources/available/sync-status").json()
        row = next(row for row in status if row["source_id"] == SODA_WILDCARDS_ID)
        assert row["path"] == ""
        assert row["status"] == "missing"
        endpoint = f"/api/sources/{SODA_WILDCARDS_ID}"
        assert client.put(f"{endpoint}/local-mapping", json={"path": str(catalog)}).is_success
        assert client.put(f"{endpoint}/source-mode", json={"mode": "remote"}).status_code == 422
        assert client.post("/api/import").json()["sources"] == {SODA_WILDCARDS_ID: 1}
        facets = client.get(f"{endpoint}/facets").json()
        assert facets["lines"] == ["cinema_style"]
        assert facets["categories"] == ["cinema_style/narrative_stills"]
        assert facets["labels"]["cinema_style/narrative_stills"] == "叙事剧照"
        for query in (
            "Rain on the Eaves",
            "电影构图",
            "叙事剧照",
            "雨滴",
            "anima panorama",
            "电影构图 雨滴",
            "panorama 雨滴",
            "rainy panorama",
        ):
            data = client.get("/api/search", params={"query": query, "has_visual": True}).json()
            assert data["total"] == 1
            assert data["results"][0]["external_id"] == "cs_001"
        entry = client.get("/api/search", params={"source_id": SODA_WILDCARDS_ID}).json()[
            "results"
        ][0]
        assert entry["title"] == "屋檐下的雨 / Rain on the Eaves"
        assert entry["kind"] == "wildcard"
        assert entry["content"] == "krea2 rainy eaves"
        meta = entry["metadata"]
        assert meta["aspect_hint"] == "wide_21x9"
        assert meta["verify_criteria"] == "伞面要落满雨滴"
        assert meta["compiled"] == catalog_entry("cs_001")["compiled"]
        assert {"cinema_style", "narrative_stills", "电影构图", "叙事剧照"} <= set(meta["tags"])
        assert len(entry["visuals"]) == 2
        for visual, ref in zip(entry["visuals"], meta["image_refs"], strict=True):
            for key in ("thumbnail_url", "original_url"):
                response = client.get(visual[key])
                assert response.headers["content-type"] == "image/webp"
                assert response.content == before[(catalog / ref["path"]).relative_to(catalog)]
    assert before == {
        p.relative_to(catalog): p.read_bytes() for p in catalog.rglob("*") if p.is_file()
    }
    assert not list(settings.thumbnails_root.rglob("*.webp"))
    git.assert_not_called()


def test_incremental_import_updates_changed_entries_and_preview_membership(settings, catalog):
    db = PromptDatabase(settings.database_path)
    service = SourceSyncService(settings, db)
    service.map_local_source(SODA_WILDCARDS_ID, catalog)
    service.job({"source_ids": [SODA_WILDCARDS_ID], "clone_missing": True}, Mock())
    first = db.search()[0]
    db.save_mark(
        source_id=SODA_WILDCARDS_ID, external_id="cs_001", favorite=True, rating=5, note="留用"
    )
    report = import_report(settings, db)
    assert report["sources"] == {SODA_WILDCARDS_ID: 1}
    assert db.search()[0]["updated_at"] == first["updated_at"]
    revision = db.list_sources()[0]["commit_hash"]
    (catalog / "previews/krea2/cs_001.webp").unlink()
    import_report(settings, db)
    assert db.list_sources()[0]["commit_hash"] != revision
    assert db.search()[0]["metadata"]["image_paths"] == ["previews/anima/cs_001.webp"]
    modified = catalog_entry("cs_001", title_en="After the Storm")
    added = catalog_entry("world", title_en="", compiled={"moss": {"flex": "Empty city square"}})
    write_catalog(catalog, [modified, added])
    assert import_report(settings, db)["sources"] == {SODA_WILDCARDS_ID: 2}
    row = db.search("After the Storm", favorites_only=True)[0]
    assert row["id"] == first["id"]
    assert row["user_note"] == "留用"
    assert row["updated_at"] != first["updated_at"]
    assert len(db.search(model_family="moss", category="cinema_style")) == 2
    assert len(db.search(model_family="anima", category="cinema_style/narrative_stills")) == 1
    empty = db.search("Empty city square")[0]
    assert empty["title"] == "屋檐下的雨"
    assert not empty["metadata"]["image_refs"]
    write_catalog(catalog, [added])
    import_report(settings, db)
    assert [r["external_id"] for r in db.search()] == ["world"]
    assert db.search()[0]["updated_at"] == empty["updated_at"]


@pytest.mark.parametrize("old_entries", [[], [catalog_entry("stale")]])
def test_concurrent_reimport_keeps_newest_catalog(settings, tmp_path, monkeypatch, old_entries):
    db = PromptDatabase(settings.database_path)
    root = tmp_path / "catalog"
    write_catalog(root, old_entries)
    SourceSyncService(settings, db).map_local_source(SODA_WILDCARDS_ID, root)
    scanned, resume = Event(), Event()

    def pause_first_scan(path):
        snapshot = load_soda_catalog(path)
        if not scanned.is_set():
            scanned.set()
            assert resume.wait(10), "Timed out waiting for the newer import"
        return snapshot

    monkeypatch.setattr("prompt_hub.importers.load_soda_catalog", pause_first_scan)
    with ThreadPoolExecutor(max_workers=1) as worker:
        old_import = worker.submit(import_report, settings, db, {SODA_WILDCARDS_ID})
        try:
            assert scanned.wait(10)
            write_catalog(root, [catalog_entry("latest")])
            assert not import_report(settings, db, {SODA_WILDCARDS_ID})["failed"]
        finally:
            resume.set()
        assert not old_import.result(timeout=10)["failed"]
    assert [row["external_id"] for row in db.search()] == ["latest"]


def test_catalog_keyword_results_keep_legacy_substrings_ranking_and_pagination(settings, catalog):
    db = PromptDatabase(settings.database_path)
    SourceSyncService(settings, db).map_local_source(SODA_WILDCARDS_ID, catalog)
    import_report(settings, db)
    db.upsert_source(
        source_id="legacy",
        name="Legacy",
        source_type="local",
        url="",
        local_path="",
        commit_hash="",
        license_name="",
        notes="",
    )
    db.upsert_entry(EntryInput("legacy", "rain", "prompt", "屋外雨滴落下", "panorama"))
    for query in ("雨滴", "panorama"):
        first, count = db.search_page(query, limit=1)
        second, _ = db.search_page(query, offset=1, limit=1)
        assert count == 2
        assert {first[0]["source_id"], second[0]["source_id"]} == {"legacy", SODA_WILDCARDS_ID}
    assert db.search("panorama")[0]["source_id"] == "legacy"


def test_preview_switches_with_successful_index_and_stays_offline_if_disconnected(
    settings, catalog, tmp_path
):
    db = PromptDatabase(settings.database_path)
    service = SourceSyncService(settings, db)
    replacement = tmp_path / "replacement"
    replacement_entry = catalog_entry("cs_001", title_zh="新目录")
    write_catalog(replacement, [replacement_entry])
    new_preview = write_preview(replacement, "anima", "cs_001")
    Image.new("RGB", (8, 8), "red").save(new_preview)
    relative = "previews/anima/cs_001.webp"
    url = f"/media/{SODA_WILDCARDS_ID}/thumbnail/{relative}"
    original = (catalog / relative).read_bytes()
    with TestClient(create_app(settings)) as client:
        service.map_local_source(SODA_WILDCARDS_ID, catalog)
        import_report(settings, db)
        assert client.get(url).content == original
        service.map_local_source(SODA_WILDCARDS_ID, replacement)
        assert client.get(url).content == original
        write_catalog(replacement, [{"id": "broken"}])
        assert import_report(settings, db)["failed"]
        assert client.get(url).content == original
        write_catalog(replacement, [replacement_entry])
        assert not import_report(settings, db)["failed"]
        assert db.search("新目录")[0]["external_id"] == "cs_001"
        assert client.get(url).content == new_preview.read_bytes()
        new_preview.unlink()
        assert client.get(url).status_code == 404


def test_single_source_sync_preserves_unselected_indexes_and_thumbnails(
    source_tree, catalog, monkeypatch
):
    db = PromptDatabase(source_tree.database_path)
    service = SourceSyncService(source_tree, db)
    service.map_local_source(SODA_WILDCARDS_ID, catalog)
    monkeypatch.setattr("prompt_hub.importers._git_commit", lambda _path: "fixture")
    import_report(source_tree, db)
    clio = db.search(source_id="clio-style-preview")[0]
    path = source_tree.git_sources_root / "clio-style-preview" / "styles.json"
    path.write_text('[{"name":"Changed","prompt":"new text"}]', encoding="utf-8")
    build_thumbnails = Mock(side_effect=AssertionError("An unrelated source was refreshed"))
    monkeypatch.setattr("prompt_hub.importers.build_kisega_thumbnails", build_thumbnails)
    result = service.job({"source_ids": [SODA_WILDCARDS_ID]}, Mock())
    assert not result["index_failed"]
    assert result["entry_counts"] == {SODA_WILDCARDS_ID: 1}
    assert db.search(source_id="clio-style-preview") == [clio]
    build_thumbnails.assert_not_called()


@pytest.mark.parametrize(
    "case", ["duplicate", "unsafe-id", "empty", "broken", "line-label", "subline-label", "tags"]
)
def test_unsuccessful_scan_keeps_index(settings, case):
    root = settings.git_sources_root / "Soda-Wildcards"
    entry = catalog_entry("demo_01")
    write_catalog(root, [entry])
    assert next(
        s for s in discover_sources(settings) if s.source_id == SODA_WILDCARDS_ID
    ).local_only
    db = PromptDatabase(settings.database_path)
    import_report(settings, db)
    entries = {
        "duplicate": [entry, entry],
        "unsafe-id": [{**entry, "id": "../escape"}],
        "empty": [],
        "broken": [{**entry, "compiled": {}}],
        "line-label": [{**entry, "line_label": 7}],
        "subline-label": [{**entry, "subline_label": True}],
        "tags": [{**entry, "tags": "urban"}],
    }
    write_catalog(root, entries[case])
    assert import_report(settings, db)["failed"][0]["source_id"] == SODA_WILDCARDS_ID
    assert db.search()[0]["external_id"] == "demo_01"


@pytest.mark.parametrize(
    "path",
    [
        "dist/review_catalog.json",
        "previews/moss/x.webp",
        "previews/anima/../x.webp",
        r"previews/anima/..\escape.webp",
    ],
)
def test_media_rejects_paths_outside_preview_folders(settings, catalog, path):
    service = SourceSyncService(settings, PromptDatabase(settings.database_path))
    service.map_local_source(SODA_WILDCARDS_ID, catalog)
    assert resolve_media_path(settings, SODA_WILDCARDS_ID, "original", path) is None
