"""Gallery schema, query filters and database row projections."""

from __future__ import annotations

import json
from collections.abc import Mapping
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any

from prompt_hub.gallery_files import GalleryError, _safe_root

if TYPE_CHECKING:
    import sqlite3


GALLERY_KINDS = {"work", "reference"}
REFERENCE_PURPOSES = {"style", "composition", "action", "lighting", "scene", "all"}
_OFFLINE_ASSET = (
    "EXISTS (SELECT 1 FROM gallery_origins o WHERE o.asset_id = gallery_assets.asset_id) "
    "AND NOT EXISTS (SELECT 1 FROM gallery_origins o "
    "WHERE o.asset_id = gallery_assets.asset_id AND o.missing = 0)"
)
# The local gallery grid needs only display fields and the recorded resources for its badges.
CARD_COLUMNS = """
    asset_id, kind, title, favorite, albums_json,
    json_extract(image_json, '$.filename') AS filename,
    json_extract(image_json, '$.width') AS width,
    json_extract(image_json, '$.height') AS height,
    json_extract(image_json, '$.hub_generation.backend') AS backend,
    json_extract(image_json, '$.hub_generation.recipe.creation_origin') AS creation_origin,
    json_extract(image_json, '$.metadata.generation_evidence.extractor_version') AS version,
    json_extract(image_json, '$.metadata.generation_evidence.final_generation.status') AS status,
    json_extract(image_json, '$.metadata.generation_evidence.final_generation.models',
                 '$.metadata.generation_evidence.final_generation.loras') AS resources,
    json_extract(image_json, '$.metadata.generation_evidence.final_generation.lora_source.kind')
        AS lora_source_kind,
    json_extract(image_json, '$.metadata.generation_evidence.final_generation.lora_source.status')
        AS lora_source_status,
    EXISTS(SELECT 1 FROM gallery_origins o
           WHERE o.asset_id = gallery_assets.asset_id AND o.missing = 0) AS online
"""
GALLERY_SCHEMA = """
CREATE TABLE IF NOT EXISTS gallery_roots (
    root_id TEXT PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('work', 'reference')),
    recursive INTEGER NOT NULL DEFAULT 1,
    last_scan_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS gallery_assets (
    asset_id TEXT PRIMARY KEY,
    sha256 TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK (kind IN ('work', 'reference')),
    title TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    albums_json TEXT NOT NULL DEFAULT '[]',
    favorite INTEGER NOT NULL DEFAULT 0,
    project_id TEXT NOT NULL DEFAULT '',
    image_json TEXT NOT NULL,
    analysis_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS gallery_assets_kind_updated
ON gallery_assets(kind, updated_at DESC);
CREATE TABLE IF NOT EXISTS gallery_origins (
    root_id TEXT NOT NULL,
    relative_path TEXT NOT NULL,
    asset_id TEXT NOT NULL REFERENCES gallery_assets(asset_id),
    size_bytes INTEGER NOT NULL,
    mtime_ns INTEGER NOT NULL,
    seen_scan TEXT NOT NULL DEFAULT '',
    missing INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (root_id, relative_path)
);
CREATE INDEX IF NOT EXISTS gallery_origins_asset ON gallery_origins(asset_id);
CREATE TABLE IF NOT EXISTS gallery_exclusions (
    sha256 TEXT PRIMARY KEY,
    removed_at TEXT NOT NULL
);
"""


def decorate_asset(
    row: sqlite3.Row,
    origins: list[sqlite3.Row],
    *,
    include_raw: bool = True,
    online: bool | None = None,
) -> dict[str, Any]:
    image = json.loads(row["image_json"])
    if not include_raw:
        metadata = image.get("metadata", {})
        image["metadata"] = {
            key: value
            for key, value in metadata.items()
            if key not in {"prompt", "workflow", "parameters"}
        }
        snapshot = image.get("project_snapshot")
        if isinstance(snapshot, dict):
            image["project_snapshot"] = {
                key: value for key, value in snapshot.items() if key != "generation"
            }
        for key in ("hub_generation", "hub_generations"):
            records = image.get(key)
            if records:

                def summary(record: dict[str, Any]) -> dict[str, Any]:
                    return {
                        "backend": record.get("backend"),
                        "job_id": record.get("job_id"),
                        "recipe": {
                            "creation_origin": record.get("recipe", {}).get("creation_origin")
                        },
                    }

                image[key] = (
                    [summary(record) for record in records]
                    if isinstance(records, list)
                    else summary(records)
                )
    asset_id = row["asset_id"]
    # Lists use the last scan. Opening the detail or original checks the file itself.
    if online is None:
        online = any(not origin["missing"] for origin in origins)
    availability = "online" if online else "offline"
    analysis = json.loads(row["analysis_json"])
    stale = bool(analysis) and (
        availability == "offline" or analysis.get("source_sha256") != row["sha256"]
    )
    return {
        **image,
        "safety": image.get("safety", "unrated"),
        **{
            key: row[key]
            for key in (
                "asset_id",
                "sha256",
                "kind",
                "title",
                "note",
                "author",
                "source_url",
                "project_id",
                "created_at",
                "updated_at",
            )
        },
        "favorite": bool(row["favorite"]),
        "tags": json.loads(row["tags_json"]),
        "albums": json.loads(row["albums_json"]),
        "analysis": {**analysis, "stale": stale} if analysis else {},
        "analysis_stale": stale,
        "availability": availability,
        "origins": [
            {
                "root_id": origin["root_id"],
                "source_kind": "directory_mapping" if origin["root_id"] else "manual_upload",
                "source_root": origin["path"] or "",
                "relative_path": origin["relative_path"],
                "label": origin["label"] or "手动上传",
                "missing": bool(origin["missing"]),
            }
            for origin in origins
        ],
        "original_url": f"/api/gallery/assets/{asset_id}/media/original",
        "thumbnail_url": f"/api/gallery/assets/{asset_id}/media/thumbnail",
    }


def _root_from_row(row: sqlite3.Row) -> dict[str, Any]:
    data = dict(row)
    data["recursive"] = bool(data["recursive"])
    data["availability"] = "online" if _safe_root(Path(data["path"])) else "offline"
    return data


def _card_from_row(row: sqlite3.Row) -> dict[str, Any]:
    asset_id = row["asset_id"]
    models, loras = json.loads(row["resources"])
    evidence = {
        "extractor_version": row["version"],
        "final_generation": {
            "status": row["status"],
            "models": models or [],
            "loras": loras or [],
            "lora_source": {"kind": row["lora_source_kind"], "status": row["lora_source_status"]},
        },
    }
    return {
        **{key: row[key] for key in ("asset_id", "kind", "title", "filename", "width", "height")},
        "favorite": bool(row["favorite"]),
        "albums": json.loads(row["albums_json"]),
        "metadata": {"generation_evidence": evidence},
        "hub_generation": {
            "backend": row["backend"],
            "recipe": {"creation_origin": row["creation_origin"]},
        }
        if row["backend"] or row["creation_origin"]
        else None,
        "availability": "online" if row["online"] else "offline",
        "original_url": f"/api/gallery/assets/{asset_id}/media/original",
        "thumbnail_url": f"/api/gallery/assets/{asset_id}/media/thumbnail",
    }


def asset_filters(
    *,
    kind: str,
    q: str,
    album: str,
    model: str,
    lora: str,
    favorite: bool,
    backend: str,
    root_id: str,
    folder: str,
    availability: str,
) -> tuple[str, list[Any]]:
    conditions, values = _source_filters(
        availability=availability, root_id=root_id, folder=folder, backend=backend
    )
    if kind != "all":
        conditions.append("kind = ?")
        values.append(_valid_kind(kind))
    if q.strip():
        conditions.append(
            "(title LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\' "
            "OR author LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\' "
            "OR EXISTS (SELECT 1 FROM json_each(albums_json) WHERE value LIKE ? ESCAPE '\\'))"
        )
        escaped = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        values.extend([f"%{escaped}%"] * 5)
    if album:
        conditions.append("EXISTS (SELECT 1 FROM json_each(albums_json) WHERE value = ?)")
        values.append(album)
    if favorite:
        conditions.append("favorite = 1")
    if model:
        conditions.append(
            "(EXISTS (SELECT 1 FROM json_each(image_json, "
            "'$.metadata.generation_evidence.final_generation.models') "
            "WHERE json_extract(value, '$.name') = ? "
            "AND json_extract(value, '$.kind') IN ('checkpoint', 'diffusion_model')) "
            "OR (json_extract(image_json, '$.metadata.source') = 'parameters' "
            "AND json_extract(image_json, '$.metadata.checkpoint') = ?))"
        )
        values.extend([model, model])
    if lora:
        conditions.append(
            "EXISTS (SELECT 1 FROM json_each(image_json, "
            "'$.metadata.generation_evidence.final_generation.loras') "
            "WHERE json_extract(value, '$.name') = ?)"
        )
        values.append(lora)
    return " AND ".join(conditions), values


def _source_filters(
    *, availability: str, root_id: str, folder: str, backend: str
) -> tuple[list[str], list[Any]]:
    conditions = ["1 = 1"]
    values: list[Any] = []
    if availability == "online":
        conditions.append(
            "(EXISTS (SELECT 1 FROM gallery_origins o "
            "WHERE o.asset_id = gallery_assets.asset_id AND o.missing = 0) "
            "OR NOT EXISTS (SELECT 1 FROM gallery_origins o "
            "WHERE o.asset_id = gallery_assets.asset_id))"
        )
    elif availability == "offline":
        conditions.append(_OFFLINE_ASSET)
    if root_id:
        if folder:
            escaped_folder = (
                folder.strip()
                .replace("\\", "/")
                .strip("/")
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_")
            )
            conditions.append(
                "EXISTS (SELECT 1 FROM gallery_origins o "
                "WHERE o.asset_id = gallery_assets.asset_id AND o.root_id = ? "
                "AND o.missing = 0 AND o.relative_path LIKE ? ESCAPE '\\')"
            )
            values.extend([root_id, f"{escaped_folder}/%"])
        else:
            conditions.append(
                "EXISTS (SELECT 1 FROM gallery_origins o "
                "WHERE o.asset_id = gallery_assets.asset_id AND o.root_id = ? "
                "AND o.missing = 0)"
            )
            values.append(root_id)
    if backend == "agent":
        conditions.append(
            "(json_extract(image_json, '$.hub_generation.recipe.creation_origin') = 'agent' "
            "OR EXISTS (SELECT 1 FROM json_each(image_json,'$.hub_generations') "
            "WHERE json_extract(value,'$.recipe.creation_origin')='agent'))"
        )
    elif backend:
        conditions.append(
            "(json_extract(image_json, '$.hub_generation.backend') = ? "
            "OR EXISTS (SELECT 1 FROM json_each(image_json,'$.hub_generations') "
            "WHERE json_extract(value,'$.backend')=?))"
        )
        values.extend([backend, backend])
    return conditions, values


def _metadata_map(raw: str | None) -> Mapping[str, Any]:
    try:
        value = json.loads(raw or "{}")
    except ValueError:
        return {}
    return value if isinstance(value, Mapping) else {}


def _has_saved_details(row: sqlite3.Row, image_meta: Mapping[str, Any]) -> bool:
    return bool(
        int(row["favorite"] or 0)
        or str(row["note"] or "").strip()
        or image_meta.get("hub_generation")
        or _metadata_map(row["analysis_json"])
    )


def _valid_kind(kind: str) -> str:
    if kind not in GALLERY_KINDS:
        message = "图片分类必须为 work 或 reference"
        raise GalleryError(message)
    return kind


def _clean_strings(value: object) -> list[str]:
    if not isinstance(value, list):
        message = "标签和图集必须为列表"
        raise GalleryError(message)
    return list(dict.fromkeys(str(item).strip()[:180] for item in value if str(item).strip()))[:100]


def _dump(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, allow_nan=False)


def _now() -> str:
    return datetime.now(UTC).isoformat()
