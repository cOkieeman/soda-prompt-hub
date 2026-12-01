from __future__ import annotations

import hashlib
import json
from collections import Counter, defaultdict
from dataclasses import replace
from typing import TYPE_CHECKING

from prompt_hub.schema_migrations import record_schema_migration

if TYPE_CHECKING:
    import sqlite3
    from collections.abc import Iterable

    from prompt_hub.database_support import EntryInput

CLIO = "clio-style-preview"
WILDCARDS = "sd-wildcards"
POSITIONAL_SOURCES = {CLIO, WILDCARDS}


def _initialize_aliases(connection: sqlite3.Connection) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS entry_id_aliases (
            source_id TEXT NOT NULL,
            old_id TEXT NOT NULL,
            target_id TEXT,
            snapshot_json TEXT NOT NULL DEFAULT '{}',
            PRIMARY KEY (source_id, old_id)
        )
        """
    )
    record_schema_migration(connection, "entry_id_aliases", 1, "Stable imported entry identities")


def _content_id(source: str, title: str, content: str, category: str, path: str) -> str:
    parts = [title, content, category] if source == CLIO else [path, content]
    digest = hashlib.sha256(json.dumps(parts, ensure_ascii=False).encode()).hexdigest()
    return f"{'style' if source == CLIO else 'wildcard'}:text:{digest}"


def _entry_content_id(entry: EntryInput) -> str:
    title = "" if (entry.metadata or {}).get("unnamed") else entry.title
    return _content_id(entry.source_id, title, entry.content, entry.category, entry.source_path)


def _identity(entry: EntryInput) -> str:
    native = (entry.metadata or {}).get("upstream_id")
    if native is None or native == "":
        return _entry_content_id(entry)
    if isinstance(native, bool) or not isinstance(native, (str, int)):
        message = "Invalid Clio upstream ID"
        raise TypeError(message)
    # Hashing keeps arbitrary provider IDs inside the public API length limit.
    return "style:id:" + hashlib.sha256(str(native).encode()).hexdigest()


def stable_entries(entries: list[EntryInput]) -> list[EntryInput]:
    identities = [_identity(entry) for entry in entries]
    totals = Counter(identities)
    occurrence: Counter[str] = Counter()
    result = []
    for entry, identity in zip(entries, identities, strict=True):
        external_id = identity
        if totals[identity] > 1:
            if identity.startswith("style:id:"):
                message = f"Duplicate Clio upstream ID: {(entry.metadata or {}).get('upstream_id')}"
                raise ValueError(message)
            occurrence[identity] += 1
            # Distinguish identical occurrences without assigning their marks to a survivor
            # if the number of copies changes.
            external_id = f"{identity}:copy:{occurrence[identity]}-of-{totals[identity]}"
        result.append(replace(entry, external_id=external_id))
    return result


def _old_position(entry: EntryInput) -> str:
    metadata = entry.metadata or {}
    if entry.source_id == CLIO:
        return f"style:{metadata['index']}"
    return f"{entry.source_path}:{metadata['line']}"


def _is_old_position(source_id: str, external_id: str) -> bool:
    path, _, position = external_id.rpartition(":")
    if not position.isascii() or not position.isdecimal():
        return False
    return path == "style" if source_id == CLIO else path.startswith("wildcards/")


def _snapshot_keys(row: sqlite3.Row) -> set[str]:
    source, title, content, category, path = (
        row["source_id"],
        row["title"],
        row["content"],
        row["category"],
        row["source_path"],
    )
    keys = {_content_id(source, title, content, category, path)}
    index = row["external_id"].removeprefix("style:")
    if (
        source == CLIO
        and index.isascii()
        and index.isdecimal()
        and title == f"Style {int(index) + 1}"
    ):
        # Legacy Clio supplied this position-dependent title for anonymous styles.
        keys.add(_content_id(source, "", content, category, path))
    return keys


def _snapshot_aliases(rows: list[sqlite3.Row], entries: list[EntryInput]) -> dict[str, str | None]:
    candidates: dict[str, set[str]] = defaultdict(set)
    for entry in entries:
        candidates[_entry_content_id(entry)].add(entry.external_id)
    keys_by_row = [(row["external_id"], _snapshot_keys(row)) for row in rows]
    frequency = Counter(key for _, keys in keys_by_row for key in keys)
    aliases: dict[str, str | None] = {}
    for old, keys in keys_by_row:
        targets = {target for key in keys for target in candidates[key]}
        if all(frequency[key] == 1 for key in keys) and len(targets) == 1:
            aliases[old] = targets.pop()
        elif not targets and len(keys) == 1 and frequency[next(iter(keys))] == 1:
            # Absent records with a unique snapshot can regain their mark if that exact
            # content returns to an ID-less source.
            aliases[old] = next(iter(keys))
        else:
            aliases[old] = None
    return aliases


def migrate_positional_marks(
    connection: sqlite3.Connection, source_id: str, entries: list[EntryInput]
) -> None:
    """Bind historical positions once, before replacing the old index in the same transaction."""
    if source_id not in POSITIONAL_SOURCES or not entries:
        return
    prefixes = ("style:text:", "style:id:") if source_id == CLIO else ("wildcard:text:",)
    if not all(entry.external_id.startswith(prefixes) for entry in entries):
        return
    if not connection.in_transaction:
        connection.execute("BEGIN IMMEDIATE")
    _initialize_aliases(connection)
    if connection.execute(
        "SELECT 1 FROM entry_id_aliases WHERE source_id=? LIMIT 1", (source_id,)
    ).fetchone():
        return
    old_rows = connection.execute(
        "SELECT source_id, external_id, title, content, category, source_path "
        "FROM entries WHERE source_id=?",
        (source_id,),
    ).fetchall()
    marks = {
        row["external_id"]
        for row in connection.execute(
            "SELECT external_id FROM user_marks WHERE source_id=?", (source_id,)
        )
    }
    aliases: dict[str, str | None]
    positional_marks = {old for old in marks if _is_old_position(source_id, old)}
    if old_rows or marks:
        aliases = _snapshot_aliases(
            [row for row in old_rows if _is_old_position(source_id, row["external_id"])], entries
        )
        for orphan in positional_marks.difference(aliases):
            aliases[orphan] = None
    else:
        aliases = {_old_position(entry): entry.external_id for entry in entries}
    for old in positional_marks:
        target = aliases[old]
        if target in marks:
            # Never overwrite the user's other note or rating.
            aliases[old] = None
        elif target is not None:
            connection.execute(
                "UPDATE user_marks SET external_id=? WHERE source_id=? AND external_id=?",
                (target, source_id, old),
            )
    snapshots = {
        row["external_id"]: json.dumps(dict(row), ensure_ascii=False)
        for row in old_rows
        if row["external_id"] in positional_marks and aliases[row["external_id"]] is None
    }
    connection.executemany(
        "INSERT INTO entry_id_aliases(source_id, old_id, target_id, snapshot_json) "
        "VALUES (?, ?, ?, ?)",
        ((source_id, old, target, snapshots.get(old, "{}")) for old, target in aliases.items()),
    )


def unresolved_marks(
    connection: sqlite3.Connection, source_ids: Iterable[str]
) -> dict[str, list[str]]:
    selected = POSITIONAL_SOURCES.intersection(source_ids)
    if not selected or not _has_aliases(connection):
        return {}
    result = {}
    for source_id in selected:
        unresolved = [
            row[0]
            for row in connection.execute(
                "SELECT a.old_id FROM entry_id_aliases a JOIN user_marks m "
                "ON a.source_id=m.source_id AND a.old_id=m.external_id "
                "WHERE a.source_id=? AND a.target_id IS NULL ORDER BY a.old_id",
                (source_id,),
            )
        ]
        if unresolved:
            result[source_id] = unresolved
    return result


def _has_aliases(connection: sqlite3.Connection) -> bool:
    return (
        connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='entry_id_aliases'"
        ).fetchone()
        is not None
    )


def resolve_positional_id(connection: sqlite3.Connection, source_id: str, external_id: str) -> str:
    if source_id not in POSITIONAL_SOURCES or not _is_old_position(source_id, external_id):
        return external_id
    if _has_aliases(connection):
        alias = connection.execute(
            "SELECT target_id FROM entry_id_aliases WHERE source_id=? AND old_id=?",
            (source_id, external_id),
        ).fetchone()
        if alias is not None and alias["target_id"] is not None:
            return alias["target_id"]
    return external_id
