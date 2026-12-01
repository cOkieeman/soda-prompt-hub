from __future__ import annotations

import json
import time

import pytest
from fastapi.testclient import TestClient

from prompt_hub.api import create_app
from prompt_hub.database import EntryInput, PromptDatabase
from prompt_hub.import_identities import CLIO, WILDCARDS
from prompt_hub.importers import import_report
from prompt_hub.source_sync import SourceSyncService


@pytest.fixture(params=[CLIO, WILDCARDS])
def source(request, tmp_path, settings):
    source_id = request.param
    root = tmp_path / source_id
    if source_id == CLIO:
        (root / "gallery").mkdir(parents=True)
        (root / "gallery/manifest.json").write_text('{"sections":{"krea2":{"images":[]}}}')
        (root / "styles.json").write_text("[]")
    else:
        (root / "wildcards").mkdir(parents=True)
        (root / "wildcards/list.txt").touch()
    db = PromptDatabase(settings.database_path)
    db.initialize()
    SourceSyncService(settings, db).map_local_source(source_id, root)
    return source_id, root, db


def write_entries(root, contents):
    if root.name == CLIO:
        # Different Clio records may share a display name.
        styles = [{"name": "Style", "prompt": content} for content in contents]
        (root / "styles.json").write_text(json.dumps(styles), encoding="utf-8")
    else:
        (root / "wildcards/list.txt").write_text("\n".join(contents), encoding="utf-8")


def position(source_id, index):
    return f"style:{index}" if source_id == CLIO else f"wildcards/list.txt:{index + 1}"


def seed_legacy(source, contents):
    source_id, root, db = source
    db.upsert_source(
        source_id=source_id,
        name=source_id,
        source_type="local",
        url="",
        local_path=str(root),
        commit_hash="legacy",
        license_name="",
        notes="",
    )
    with db.connect() as connection:
        entries = [
            EntryInput(
                source_id=source_id,
                external_id=position(source_id, i),
                kind="style" if source_id == CLIO else "wildcard",
                title="Style" if source_id == CLIO else content,
                content=content,
                category="style" if source_id == CLIO else "list",
                source_path="styles.json" if source_id == CLIO else "wildcards/list.txt",
            )
            for i, content in enumerate(contents)
        ]
        db.replace_source_entries(source_id, entries, connection=connection)
        connection.commit()


def mark(db, source_id, entry_id, note="personal"):
    return db.save_mark(
        source_id=source_id, external_id=entry_id, favorite=True, rating=4, note=note
    )


def row_ids(db, source_id):
    return {row["content"]: row["external_id"] for row in db.search(source_id=source_id)}


def test_existing_marks_follow_snapshot_across_insertion_removal_and_reimport(settings, source):
    source_id, root, db = source
    seed_legacy(source, ["first", "second"])
    old_id = position(source_id, 1)
    mark(db, source_id, old_id)
    write_entries(root, ["new", "first", "second"])
    report = import_report(settings, db)
    assert not report["failed"]
    assert not report["unresolved_marks"]
    row = db.search(favorites_only=True)[0]
    assert (row["content"], row["user_rating"], row["user_note"]) == ("second", 4, "personal")
    ids = row_ids(db, source_id)
    assert row["external_id"] != old_id
    assert mark(db, source_id, old_id, "via saved link")["external_id"] == ids["second"]
    write_entries(root, ["new", "first"])
    import_report(settings, db)
    assert not db.search(favorites_only=True)
    with pytest.raises(KeyError):
        mark(db, source_id, old_id)
    write_entries(root, ["second", "new", "first"])
    import_report(settings, db)
    assert row_ids(db, source_id) == ids
    assert db.search(favorites_only=True)[0]["user_note"] == "via saved link"
    db.delete_entry(source_id, old_id, purge_marks=True)
    assert set(row_ids(db, source_id)) == {"new", "first"}


def test_fresh_import_retains_initial_positional_links(settings, source):
    source_id, root, db = source
    write_entries(root, ["A", "B"])
    import_report(settings, db)
    ids = row_ids(db, source_id)
    write_entries(root, ["B", "C", "A"])
    import_report(settings, db)
    mark(db, source_id, position(source_id, 0))
    row = db.search(favorites_only=True)[0]
    assert (row["content"], row["external_id"]) == ("A", ids["A"])


def test_ambiguous_legacy_marks_remain_detached_and_auditable(settings, source):
    source_id, root, db = source
    seed_legacy(source, ["same", "same", "other"])
    first, second = position(source_id, 0), position(source_id, 1)
    mark(db, source_id, first, "first note")
    mark(db, source_id, second, "second note")
    write_entries(root, ["other", "same"])
    for _ in range(2):
        report = import_report(settings, db)
        assert report["unresolved_marks"] == {source_id: sorted([first, second])}
        assert not db.search(favorites_only=True)
        with db.connect() as connection:
            saved = connection.execute(
                "SELECT m.note, a.snapshot_json FROM user_marks m JOIN entry_id_aliases a "
                "ON a.source_id=m.source_id AND a.old_id=m.external_id"
            ).fetchall()
        assert {r["note"] for r in saved} == {"first note", "second note"}
        assert {json.loads(r["snapshot_json"])["content"] for r in saved} == {"same"}
    with pytest.raises(KeyError):
        mark(db, source_id, first)


def test_snapshot_retains_removed_mark_and_never_reuses_an_orphan_position(settings, source):
    source_id, root, db = source
    seed_legacy(source, ["removed", "orphan", "present"])
    removed = position(source_id, 0)
    orphan = position(source_id, 1)
    mark(db, source_id, removed, "returns")
    mark(db, source_id, orphan, "no snapshot")
    db.delete_entry(source_id, orphan)
    write_entries(root, ["present", "new"])
    report = import_report(settings, db)
    assert report["unresolved_marks"] == {source_id: [orphan]}
    assert not db.search(favorites_only=True)
    write_entries(root, ["removed", "new"])
    import_report(settings, db)
    rows = db.search(favorites_only=True)
    assert [(row["content"], row["user_note"]) for row in rows] == [("removed", "returns")]


def test_import_api_and_completed_sync_job_report_ambiguous_marks(settings, source):
    source_id, root, db = source
    seed_legacy(source, ["ambiguous", "ambiguous"])
    old = position(source_id, 0)
    mark(db, source_id, old)
    write_entries(root, ["ambiguous"])
    with TestClient(create_app(settings)) as client:
        direct = client.post("/api/import")
        direct.raise_for_status()
        assert direct.json()["unresolved_marks"] == {source_id: [old]}
        job = client.post("/api/sources/sync", json={"source_ids": [source_id]}).json()["job"]
        deadline = time.monotonic() + 5
        while job["status"] in {"queued", "running"} and time.monotonic() < deadline:
            time.sleep(0.02)
            job = client.get(f"/api/jobs/{job['job_id']}").json()
        assert job["status"] == "completed"
        assert job["result"]["unresolved_marks"] == {source_id: [old]}


def test_identical_copies_are_preserved_without_rebinding_when_a_copy_disappears(settings, source):
    source_id, root, db = source
    write_entries(root, ["same", "same", "other"])
    assert import_report(settings, db)["sources"][source_id] == 3
    copies = db.search("same", source_id=source_id)
    assert len({row["external_id"] for row in copies}) == 2
    mark(db, source_id, copies[0]["external_id"])
    write_entries(root, ["other", "same", "same"])
    import_report(settings, db)
    assert db.search(favorites_only=True)[0]["external_id"] == copies[0]["external_id"]
    write_entries(root, ["same", "other"])
    import_report(settings, db)
    assert not db.search(favorites_only=True)


def test_upstream_clio_ids_survive_renaming_and_reject_duplicates(settings, tmp_path):
    root = tmp_path / CLIO
    (root / "gallery").mkdir(parents=True)
    (root / "gallery/manifest.json").write_text('{"sections":{"krea2":{"images":[]}}}')
    path = root / "styles.json"
    item = {"id": 0, "name": "Original", "prompt": "before"}
    path.write_text(json.dumps([item]))
    db = PromptDatabase(settings.database_path)
    SourceSyncService(settings, db).map_local_source(CLIO, root)
    import_report(settings, db)
    row = db.search()[0]
    mark(db, CLIO, row["external_id"])
    changed = {"id": 0, "name": "Renamed", "prompt": "after"}
    path.write_text(json.dumps([{"id": "b", "name": "Original", "prompt": "before"}, changed]))
    import_report(settings, db)
    after = db.search(favorites_only=True)[0]
    assert (after["external_id"], after["content"]) == (row["external_id"], "after")
    path.write_text(json.dumps([changed, item]))
    assert "Duplicate Clio upstream ID" in import_report(settings, db)["failed"][0]["message"]
    assert db.search(favorites_only=True)[0]["title"] == "Renamed"


def test_failed_index_write_rolls_back_legacy_mark_migration(settings, source, monkeypatch):
    source_id, root, db = source
    seed_legacy(source, ["a", "b"])
    old = position(source_id, 1)
    mark(db, source_id, old)
    write_entries(root, ["b", "a"])

    def fail(*_args, **_kwargs):
        message = "injected failure"
        raise RuntimeError(message)

    with monkeypatch.context() as m:
        m.setattr(db, "_upsert_entry", fail)
        with pytest.raises(RuntimeError, match="injected failure"):
            import_report(settings, db)
    assert db.search(favorites_only=True)[0]["external_id"] == old
    assert db.get_source(source_id)["commit_hash"] == "legacy"
    with db.connect() as connection:
        assert not connection.execute(
            "SELECT 1 FROM sqlite_master WHERE name='entry_id_aliases'"
        ).fetchone()
    import_report(settings, db)
    assert db.search(favorites_only=True)[0]["content"] == "b"
