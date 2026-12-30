"""Persist gallery roots, files and generation history."""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import time
from contextlib import ExitStack, contextmanager, suppress
from io import BytesIO
from pathlib import Path
from threading import RLock
from typing import TYPE_CHECKING, Any
from uuid import uuid4

from PIL import Image, ImageOps

from prompt_hub.comfy_results import (
    INVALID_METADATA_NUMBER_WARNING,
    MAX_COMFY_IMAGE_BYTES,
)
from prompt_hub.gallery_files import (
    IMAGE_SUFFIXES,
    GalleryAssetInUseError,
    GalleryError,
    _inspect,
    _iter_images,
    _png_pixels,
    _read_mapped_output,
    _safe_child,
    _safe_root,
    _same_output_pixels,
)
from prompt_hub.gallery_records import (
    _OFFLINE_ASSET,
    CARD_COLUMNS,
    GALLERY_KINDS,
    GALLERY_SCHEMA,
    REFERENCE_PURPOSES,
    _card_from_row,
    _clean_strings,
    _dump,
    _has_saved_details,
    _metadata_map,
    _now,
    _root_from_row,
    _valid_kind,
    asset_filters,
    decorate_asset,
)
from prompt_hub.generation_evidence import EXTRACTOR_VERSION, inspect_generation_evidence
from prompt_hub.schema_migrations import record_schema_migration

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator, Mapping

    from prompt_hub.background_jobs import JobContext
    from prompt_hub.config import Settings

__all__ = [
    "GALLERY_KINDS",
    "GALLERY_SCHEMA",
    "IMAGE_SUFFIXES",
    "MAX_ANALYSIS_BYTES",
    "REFERENCE_PURPOSES",
    "SCAN_PROGRESS_INTERVAL",
    "GalleryAssetInUseError",
    "GalleryError",
    "GalleryStore",
]

MAX_ANALYSIS_BYTES = 100_000
SCAN_PROGRESS_INTERVAL = 0.2


class GalleryStore:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.path = settings.database_path
        self.library_root = settings.library_root.expanduser().resolve()
        self.root = self.library_root / "gallery"
        self.original_root = self.root / "original"
        self.thumbnail_root = self.root / "thumbnail"
        self._evidence_lock = RLock()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self.path, timeout=20)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        try:
            yield connection
        finally:
            connection.close()

    def initialize(self) -> None:
        self._validate_storage()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.original_root.mkdir(parents=True, exist_ok=True)
        self.thumbnail_root.mkdir(parents=True, exist_ok=True)
        with self.connect() as connection:
            connection.executescript(GALLERY_SCHEMA)
            record_schema_migration(connection, "gallery", 1, "Local mapped gallery and provenance")
            record_schema_migration(
                connection, "gallery", 2, "Gallery index deletion and scan exclusions"
            )
            connection.commit()

    def register_root(self, values: Mapping[str, Any]) -> dict[str, Any]:
        kind = _valid_kind(str(values.get("kind", "reference")))
        raw_path = Path(str(values.get("path", ""))).expanduser()
        if not raw_path.is_absolute():
            message = "请选择可访问的绝对目录路径"
            raise GalleryError(message)
        path = raw_path.resolve()
        if not path.is_dir():
            message = "画廊目录不存在或无法读取"
            raise GalleryError(message)
        if path == Path(path.anchor) or path == Path.home().resolve():
            message = "请勿登记系统根目录或整个个人主目录"
            raise GalleryError(message)
        own_root = self.root.resolve()
        if path.is_relative_to(own_root) or own_root.is_relative_to(path):
            message = "画廊来源目录不能包含 Hub 的画廊派生目录"
            raise GalleryError(message)
        with self.connect() as connection:
            connection.execute("BEGIN IMMEDIATE")
            known = connection.execute(
                "SELECT * FROM gallery_roots WHERE path = ?", (str(path),)
            ).fetchone()
            if known is not None:
                return _root_from_row(known)
            root_id = f"gallery-root-{uuid4().hex}"
            connection.execute(
                "INSERT INTO gallery_roots (root_id, path, label, kind, recursive, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (
                    root_id,
                    str(path),
                    str(values.get("label", "")).strip()[:180] or path.name,
                    kind,
                    int(bool(values.get("recursive", True))),
                    _now(),
                ),
            )
            connection.commit()
        return self.require_root(root_id)

    def list_roots(self) -> list[dict[str, Any]]:
        with self.connect() as connection:
            rows = connection.execute("SELECT * FROM gallery_roots ORDER BY created_at").fetchall()
            origin_rows = connection.execute(
                "SELECT root_id, relative_path FROM gallery_origins WHERE missing = 0"
            ).fetchall()
        counts_by_root: dict[str, int] = {}
        folders_by_root: dict[str, dict[str, int]] = {}
        for row in origin_rows:
            rid = str(row["root_id"])
            counts_by_root[rid] = counts_by_root.get(rid, 0) + 1
            rel = str(row["relative_path"] or "").replace("\\", "/")
            if "/" in rel:
                top = rel.split("/", 1)[0]
                bucket = folders_by_root.setdefault(rid, {})
                bucket[top] = bucket.get(top, 0) + 1
        result = []
        for row in rows:
            item = _root_from_row(row)
            rid = item["root_id"]
            item["online_count"] = counts_by_root.get(rid, 0)
            subfolders = folders_by_root.get(rid, {})
            item["subfolders"] = [
                {"name": name, "folder": name, "count": count}
                for name, count in sorted(subfolders.items(), key=lambda pair: pair[0].casefold())
            ]
            result.append(item)
        return result

    def require_root(self, root_id: str) -> dict[str, Any]:
        with self.connect() as connection:
            row = connection.execute(
                "SELECT * FROM gallery_roots WHERE root_id = ?", (root_id,)
            ).fetchone()
        if row is None:
            raise KeyError(root_id)
        return _root_from_row(row)

    def get_asset(self, asset_id: str) -> dict[str, Any] | None:
        self._refresh_generation_evidence(asset_id)
        with self.connect() as connection:
            row = connection.execute(
                "SELECT * FROM gallery_assets WHERE asset_id = ?", (asset_id,)
            ).fetchone()
            if row is None:
                return None
            origins = self._origins_by_asset(connection, [asset_id]).get(asset_id, [])
        return decorate_asset(row, origins, online=self._resolve_original(origins) is not None)

    def require_asset(self, asset_id: str) -> dict[str, Any]:
        asset = self.get_asset(asset_id)
        if asset is None:
            raise KeyError(asset_id)
        return asset

    def list_assets(
        self,
        *,
        kind: str = "all",
        q: str = "",
        album: str = "",
        model: str = "",
        lora: str = "",
        favorite: bool = False,
        backend: str = "",
        root_id: str = "",
        folder: str = "",
        availability: str = "all",
        offset: int = 0,
        limit: int = 48,
        card_view: bool = False,
    ) -> dict[str, Any]:
        clause, values = asset_filters(
            kind=kind,
            q=q,
            album=album,
            model=model,
            lora=lora,
            favorite=favorite,
            backend=backend,
            root_id=root_id,
            folder=folder,
            availability=availability,
        )
        offset, limit = max(0, offset), min(200, max(1, limit))
        page = (
            f"FROM gallery_assets WHERE {clause} "
            "ORDER BY updated_at DESC, rowid DESC LIMIT ? OFFSET ?"
        )
        page_values = [*values, limit, offset]
        # Model/LoRA predicates depend on upgraded evidence for the entire result set.
        # Browsing by album, kind, text or favorite only needs the evidence on this page.
        scope = (
            (f"SELECT asset_id {page}", page_values) if card_view and not (model or lora) else None
        )
        self._refresh_generation_evidence(page=scope)
        with self.connect() as connection:
            connection.execute("BEGIN")
            counts = connection.execute(
                f"SELECT COUNT(*), (SELECT COUNT(*) FROM gallery_assets WHERE {_OFFLINE_ASSET}) "
                f"FROM gallery_assets WHERE {clause}",
                values,
            ).fetchone()
            total, offline_count = int(counts[0]), int(counts[1])
            columns = CARD_COLUMNS if card_view else "*"
            rows = connection.execute(f"SELECT {columns} {page}", page_values).fetchall()
            if card_view:
                items = [_card_from_row(row) for row in rows]
            else:
                origins = self._origins_by_asset(connection, [row["asset_id"] for row in rows])
                items = [
                    decorate_asset(row, origins.get(row["asset_id"], []), include_raw=False)
                    for row in rows
                ]
        return {
            "items": items,
            "total": total,
            "offline_count": int(offline_count),
            "offset": offset,
            "limit": limit,
        }

    def list_albums(self) -> list[str]:
        with self.connect() as connection:
            rows = connection.execute(
                "SELECT DISTINCT value FROM gallery_assets, json_each(albums_json) ORDER BY value"
            ).fetchall()
        return [str(row[0]) for row in rows]

    def list_facets(self) -> dict[str, list[str]]:
        """Return names recorded in files, never inferred from image appearance."""
        self._refresh_generation_evidence()
        with self.connect() as connection:
            models = connection.execute(
                "SELECT DISTINCT json_extract(m.value, '$.name') AS name "
                "FROM gallery_assets, json_each(image_json, "
                "'$.metadata.generation_evidence.final_generation.models') m WHERE "
                "json_extract(m.value, '$.kind') IN ('checkpoint', 'diffusion_model') "
                "UNION SELECT json_extract(image_json, '$.metadata.checkpoint') AS name "
                "FROM gallery_assets WHERE json_extract(image_json, '$.metadata.source') = "
                "'parameters' ORDER BY name"
            ).fetchall()
            loras = connection.execute(
                "SELECT DISTINCT json_extract(m.value, '$.name') AS name "
                "FROM gallery_assets, json_each(image_json, "
                "'$.metadata.generation_evidence.final_generation.loras') m ORDER BY name"
            ).fetchall()
        return {
            "models": [str(row[0]) for row in models if isinstance(row[0], str) and row[0]],
            "loras": [str(row[0]) for row in loras if isinstance(row[0], str) and row[0]],
        }

    def delete_asset(self, asset_id: str) -> dict[str, Any]:
        """Delete the Hub index entry, never the owned or mapped image files."""
        self._validate_storage()
        with self.connect() as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                "SELECT sha256 FROM gallery_assets WHERE asset_id = ?", (asset_id,)
            ).fetchone()
            if row is None:
                raise KeyError(asset_id)
            # A standalone gallery may not have initialized Studio yet.
            if connection.execute(
                "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='studio_images'"
            ).fetchone():
                owners = connection.execute(
                    "SELECT DISTINCT i.project_id, p.title FROM studio_images i "
                    "LEFT JOIN creative_projects p ON p.project_id=i.project_id "
                    "WHERE i.asset_id=? ORDER BY p.title, i.project_id",
                    (asset_id,),
                ).fetchall()
                if owners:
                    projects = "、".join(owner["title"] or owner["project_id"] for owner in owners)
                    raise GalleryAssetInUseError(f"Studio 项目正在使用这张图片：{projects}。")
            connection.execute(
                "INSERT OR REPLACE INTO gallery_exclusions (sha256, removed_at) VALUES (?, ?)",
                (row["sha256"], _now()),
            )
            connection.execute("DELETE FROM gallery_origins WHERE asset_id = ?", (asset_id,))
            connection.execute("DELETE FROM gallery_assets WHERE asset_id = ?", (asset_id,))
            connection.commit()
        return {"asset_id": asset_id, "deleted": True, "source_files_deleted": False}

    def _refresh_generation_evidence(
        self, asset_id: str = "", *, page: tuple[str, list[Any]] | None = None
    ) -> None:
        """Upgrade cached summaries without touching originals or personal records."""
        condition = (
            "CAST(COALESCE(json_extract(image_json, "
            "'$.metadata.generation_evidence.extractor_version'), 0) AS INTEGER) < ?"
        )
        values: list[Any] = [EXTRACTOR_VERSION]
        if asset_id:
            condition += " AND asset_id = ?"
            values.append(asset_id)
        elif page is not None:
            query, parameters = page
            condition += f" AND asset_id IN ({query})"
            values.extend(parameters)
        with self._evidence_lock:
            while True:
                with self.connect() as connection:
                    rows = connection.execute(
                        "SELECT asset_id, image_json FROM gallery_assets "
                        f"WHERE {condition} LIMIT 100",
                        values,
                    ).fetchall()
                if not rows:
                    return
                self._validate_storage()
                updates = []
                for row in rows:
                    image = json.loads(row["image_json"])
                    metadata = image.setdefault("metadata", {})
                    old = metadata.get("generation_evidence", {})
                    evidence = inspect_generation_evidence(
                        metadata.get("prompt"),
                        metadata.get("workflow"),
                        parameters=metadata.get("parameters", ""),
                        saved_metadata=metadata.get("saved_resource_metadata"),
                    )
                    # The raw cached graph has already been normalized to null; retain its warning.
                    if INVALID_METADATA_NUMBER_WARNING in old.get("warnings", []):
                        evidence["warnings"].append(INVALID_METADATA_NUMBER_WARNING)
                    metadata["generation_evidence"] = evidence
                    updates.append((_dump(image), row["asset_id"], row["image_json"]))
                with self.connect() as connection:
                    # Avoid overwriting a concurrent import or project snapshot attachment.
                    connection.executemany(
                        "UPDATE gallery_assets SET image_json = ? "
                        "WHERE asset_id = ? AND image_json = ?",
                        updates,
                    )
                    connection.commit()

    def update_asset(self, asset_id: str, values: Mapping[str, Any]) -> dict[str, Any]:
        text_limits = {
            "title": 300,
            "note": 6000,
            "author": 300,
            "source_url": 2000,
            "project_id": 180,
        }
        updates: dict[str, Any] = {
            field: str(values[field])[:limit]
            for field, limit in text_limits.items()
            if field in values
        }
        if "kind" in values:
            updates["kind"] = _valid_kind(str(values["kind"]))
        if "favorite" in values:
            updates["favorite"] = int(bool(values["favorite"]))
        for field in ("tags", "albums"):
            if field in values:
                updates[f"{field}_json"] = _dump(_clean_strings(values[field]))
        updates["updated_at"] = _now()
        assignments = ", ".join(f"{column} = ?" for column in updates)
        with self.connect() as connection:
            connection.execute(
                f"UPDATE gallery_assets SET {assignments} WHERE asset_id = ?",
                (*updates.values(), asset_id),
            )
            connection.commit()
        return self.require_asset(asset_id)

    def confirm_analysis(self, asset_id: str, analysis: Mapping[str, Any]) -> dict[str, Any]:
        asset = self.require_asset(asset_id)
        if analysis.get("source_sha256", asset["sha256"]) != asset["sha256"]:
            message = "分析对应的图片已改变，请重新分析"
            raise GalleryError(message)
        if asset["availability"] != "online":
            message = "原图已离线或发生变化，不能确认旧分析"
            raise GalleryError(message)
        data = dict(analysis)
        encoded = _dump(data)
        if len(encoded.encode("utf-8")) > MAX_ANALYSIS_BYTES:
            message = "分析内容过长"
            raise GalleryError(message)
        # Confirmation stores a separate interpretation, never generation facts or manual fields.
        data["confirmed"] = True
        data["confirmed_at"] = _now()
        data["source_sha256"] = asset["sha256"]
        with self.connect() as connection:
            connection.execute(
                "UPDATE gallery_assets SET analysis_json = ?, updated_at = ? WHERE asset_id = ?",
                (_dump(data), _now(), asset_id),
            )
            connection.commit()
        return self.require_asset(asset_id)

    def import_bytes(self, raw: bytes, *, filename: str, kind: str = "work") -> dict[str, Any]:
        kind = _valid_kind(kind)
        inspected = _inspect(raw, filename)
        digest = inspected["sha256"]
        original_name = f"{digest}{inspected.pop('suffix')}"
        original = self.original_root / original_name
        self._validate_storage_path(original)
        if not original.is_file():
            self._write_owned_bytes(original, raw)
        asset_id, _ = self._save_image(inspected, filename=filename, kind=kind, raw=raw)
        stat = original.stat()
        self._record_origin(
            root_id="",
            relative=original_name,
            asset_id=asset_id,
            size=stat.st_size,
            mtime=stat.st_mtime_ns,
        )
        return self.require_asset(asset_id)

    def import_mapped_output(
        self,
        raw: bytes,
        *,
        root: Path,
        relatives: list[str],
        saved_digest: Callable[[str], bytes] | None = None,
    ) -> dict[str, Any] | None:
        digest = hashlib.sha256(raw).digest()
        preview_pixels = None if saved_digest is None else _png_pixels(raw)
        unverified = None
        different = {}
        for relative in relatives:
            try:
                original, after = _read_mapped_output(root, relative)
                original_digest = hashlib.sha256(original).digest()
                if original_digest != digest and not _same_output_pixels(
                    original, preview_pixels, exact_required=saved_digest is None
                ):
                    different[relative] = original_digest
                    continue
            except GalleryError as error:
                if saved_digest is None:
                    raise
                unverified = error
                continue
            filename = Path(relative).name
            inspected = _inspect(original, filename)
            source = self.register_root(
                {"path": str(root), "label": "ComfyUI output", "kind": "work"}
            )
            inspected.pop("suffix")
            asset_id, _ = self._save_image(inspected, filename=filename, kind="work", raw=original)
            self._record_origin(
                root_id=source["root_id"],
                relative=relative,
                asset_id=asset_id,
                size=after.st_size,
                mtime=after.st_mtime_ns,
            )
            return self.require_asset(asset_id)
        if unverified is not None:
            raise unverified
        # Before owning a distinct preview, confirm the mapped files belong to this
        # server. An online but incorrect mapping can contain stale namesakes.
        if saved_digest is not None and any(
            saved_digest(relative) != file_digest for relative, file_digest in different.items()
        ):
            msg = "共享輸出目錄的檔案與 ComfyUI 回傳的圖片不同，請確認目錄與檔案後重試"
            raise GalleryError(msg)
        return None

    def prune_offline(self, *, include_marked: bool = False) -> dict[str, Any]:
        with self.connect() as connection:
            has_studio_images = bool(
                connection.execute(
                    "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='studio_images'"
                ).fetchone()
            )
            rows = connection.execute(
                "SELECT asset_id, favorite, note, analysis_json, image_json "
                f"FROM gallery_assets WHERE {_OFFLINE_ASSET}"
            ).fetchall()
            to_delete: list[tuple[str, str]] = []
            kept_marked = 0
            for row in rows:
                asset_id = str(row["asset_id"])
                if (
                    has_studio_images
                    and connection.execute(
                        "SELECT 1 FROM studio_images WHERE asset_id = ? LIMIT 1", (asset_id,)
                    ).fetchone()
                ):
                    kept_marked += 1
                    continue
                image_meta = _metadata_map(row["image_json"])
                if not include_marked and _has_saved_details(row, image_meta):
                    kept_marked += 1
                    continue
                to_delete.append((asset_id, str(image_meta.get("thumbnail_name") or "")))
            if to_delete:
                ids = [(asset_id,) for asset_id, _ in to_delete]
                connection.executemany("DELETE FROM gallery_origins WHERE asset_id = ?", ids)
                connection.executemany("DELETE FROM gallery_assets WHERE asset_id = ?", ids)
                connection.commit()
        for _, thumb_name in to_delete:
            if thumb_name:
                thumb_file = _safe_child(self.thumbnail_root, thumb_name)
                if thumb_file is not None and thumb_file.is_file():
                    thumb_file.unlink(missing_ok=True)
        return {"deleted": len(to_delete), "kept_marked": kept_marked}

    def scan_root(
        self,
        root_id: str,
        *,
        context: JobContext | None = None,
        prune_unmarked: bool = False,
    ) -> dict[str, Any]:
        root = self.require_root(root_id)
        source = Path(root["path"])
        if not _safe_root(source):
            message = "画廊目录离线或已被替换，请恢复原目录后重试"
            raise GalleryError(message)
        scan = uuid4().hex
        with self.connect() as connection:
            # Keep this scan's view of the origin versions, without holding a database
            # transaction across filesystem I/O or blocking Studio receipts.
            initial_versions = dict(
                connection.execute(
                    "SELECT relative_path, seen_scan FROM gallery_origins "
                    "WHERE root_id=? AND missing=0",
                    (root_id,),
                )
            )
        report: dict[str, Any] = {
            "root_id": root_id,
            "scanned": 0,
            "imported": 0,
            "duplicates": 0,
            "unchanged": 0,
            "excluded": 0,
            "failed": [],
            "source_mode": "read-only-mapping",
        }
        next_update = time.monotonic()

        def checkpoint() -> None:
            nonlocal next_update
            if context is not None and time.monotonic() >= next_update:
                # JobContext.update checks cancellation before writing progress.
                context.update(report["scanned"], 0, "正在增量索引画廊，原图保持原位")
                next_update = time.monotonic() + SCAN_PROGRESS_INTERVAL

        checkpoint()
        for path in _iter_images(source, recursive=root["recursive"], checkpoint=checkpoint):
            relative = path.relative_to(source).as_posix()
            try:
                self._scan_image(root, path, relative, scan, report, checkpoint=checkpoint)
            except (GalleryError, OSError) as error:
                report["failed"].append({"path": relative, "error": str(error)})
            report["scanned"] += 1
        if context is not None:
            context.update(report["scanned"], report["scanned"], "正在完成画廊索引")
        with self.connect() as connection:
            unseen = connection.execute(
                "SELECT relative_path, seen_scan FROM gallery_origins "
                "WHERE root_id=? AND missing=0 AND seen_scan!=?",
                (root_id, scan),
            ).fetchall()
            connection.executemany(
                "UPDATE gallery_origins SET missing=1, seen_scan=? "
                "WHERE root_id=? AND relative_path=? AND seen_scan=? AND missing=0",
                (
                    (scan, root_id, relative, observed)
                    for relative, observed in unseen
                    if initial_versions.get(relative) == observed
                ),
            )
            connection.execute(
                "UPDATE gallery_roots SET last_scan_at = ? WHERE root_id = ?", (_now(), root_id)
            )
            connection.commit()
        if prune_unmarked:
            pruned = self.prune_offline(include_marked=False)
            report["pruned_offline"] = pruned["deleted"]
            report["kept_offline_marked"] = pruned["kept_marked"]
        return report

    def _scan_image(
        self,
        root: Mapping[str, Any],
        path: Path,
        relative: str,
        scan: str,
        report: dict[str, Any],
        *,
        checkpoint: Callable[[], None],
    ) -> None:
        source = Path(root["path"])
        candidate = _safe_child(source, relative)
        if candidate is None:
            message = "图片路径越界或不可读取"
            raise GalleryError(message)
        stat = candidate.stat()
        with self.connect() as connection:
            known = connection.execute(
                "SELECT * FROM gallery_origins WHERE root_id = ? AND relative_path = ?",
                (root["root_id"], relative),
            ).fetchone()
        if known is not None and (known["size_bytes"], known["mtime_ns"]) == (
            stat.st_size,
            stat.st_mtime_ns,
        ):
            asset = self.require_asset(known["asset_id"])
            evidence = asset.get("metadata", {}).get("generation_evidence", {})
            current_summary = all(key in evidence for key in ("models", "prompts", "sampling"))
            if (
                current_summary
                and self.resolve_asset_path(asset["asset_id"], "thumbnail") is not None
            ):
                self._record_origin(
                    root_id=root["root_id"],
                    relative=relative,
                    asset_id=known["asset_id"],
                    size=stat.st_size,
                    mtime=stat.st_mtime_ns,
                    scan=scan,
                    previous=known["seen_scan"],
                )
                report["unchanged"] += 1
                return
        if stat.st_size > MAX_COMFY_IMAGE_BYTES:
            message = "图片超过 50 MiB 限制"
            raise GalleryError(message)
        raw = candidate.read_bytes()
        checkpoint()
        after = candidate.stat()
        if (stat.st_size, stat.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
            message = "图片正在写入，请稍后重新扫描"
            raise GalleryError(message)
        inspected = _inspect(raw, path.name)
        checkpoint()
        with self.connect() as connection:
            excluded = connection.execute(
                "SELECT 1 FROM gallery_exclusions WHERE sha256 = ?", (inspected["sha256"],)
            ).fetchone()
        if excluded is not None:
            report["excluded"] += 1
            return
        inspected.pop("suffix")
        asset_id, created = self._save_image(
            inspected, filename=path.name, kind=root["kind"], raw=raw, respect_exclusions=True
        )
        if not asset_id:
            report["excluded"] += 1
            return
        self._record_origin(
            root_id=root["root_id"],
            relative=relative,
            asset_id=asset_id,
            size=after.st_size,
            mtime=after.st_mtime_ns,
            scan=scan,
            previous=known["seen_scan"] if known is not None else None,
        )
        report["imported" if created else "duplicates"] += 1

    def _save_image(
        self,
        inspected: dict[str, Any],
        *,
        filename: str,
        kind: str,
        raw: bytes,
        respect_exclusions: bool = False,
    ) -> tuple[str, bool]:
        digest = inspected["sha256"]
        thumbnail = self.thumbnail_root / f"{digest}.webp"
        self._validate_storage_path(thumbnail)
        if not thumbnail.is_file():
            with Image.open(BytesIO(raw)) as opened:
                image = ImageOps.exif_transpose(opened).convert("RGB")
                image.thumbnail((640, 640), Image.Resampling.LANCZOS)
                output = BytesIO()
                image.save(output, "WEBP", quality=84, method=4)
                self._write_owned_bytes(thumbnail, output.getvalue())
        image_data = {
            **inspected,
            "filename": Path(filename).name[:180],
            "thumbnail_name": thumbnail.name,
        }
        with self.connect() as connection:
            connection.execute("BEGIN IMMEDIATE")
            if respect_exclusions:
                # Recheck under the write lock: deletion may happen during image inspection.
                if connection.execute(
                    "SELECT 1 FROM gallery_exclusions WHERE sha256 = ?", (digest,)
                ).fetchone():
                    return "", False
            else:
                # Only an explicit upload cancels a prior scan exclusion, atomically with import.
                connection.execute("DELETE FROM gallery_exclusions WHERE sha256 = ?", (digest,))
            known = connection.execute(
                "SELECT asset_id, image_json FROM gallery_assets WHERE sha256 = ?", (digest,)
            ).fetchone()
            if known is not None:
                existing_image = json.loads(known["image_json"])
                # Re-inspection upgrades summaries without touching notes, snapshots or identity.
                existing_image.update(inspected)
                connection.execute(
                    "UPDATE gallery_assets SET image_json = ? WHERE asset_id = ?",
                    (_dump(existing_image), known["asset_id"]),
                )
                connection.commit()
                return str(known["asset_id"]), False
            asset_id = f"gallery-{uuid4().hex}"
            now = _now()
            connection.execute(
                "INSERT INTO gallery_assets "
                "(asset_id, sha256, kind, title, image_json, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (asset_id, digest, kind, Path(filename).stem[:300], _dump(image_data), now, now),
            )
            connection.commit()
        return asset_id, True

    def _record_origin(
        self,
        *,
        root_id: str,
        relative: str,
        asset_id: str,
        size: int,
        mtime: int,
        scan: str | None = None,
        previous: str | None = None,
    ) -> None:
        version = scan or (uuid4().hex if root_id else "upload")
        with self.connect() as connection:
            connection.execute("BEGIN IMMEDIATE")
            if not connection.execute(
                "SELECT 1 FROM gallery_assets WHERE asset_id = ?", (asset_id,)
            ).fetchone():
                return
            # A scanner may have inspected an old file while another writer confirmed
            # a new origin at this path. Preserve that writer's version.
            connection.execute(
                "INSERT INTO gallery_origins "
                "(root_id, relative_path, asset_id, size_bytes, mtime_ns, seen_scan) "
                "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (root_id, relative_path) "
                "DO UPDATE SET asset_id = excluded.asset_id, size_bytes = excluded.size_bytes, "
                "mtime_ns = excluded.mtime_ns, seen_scan = excluded.seen_scan, missing = 0 "
                "WHERE ? OR gallery_origins.seen_scan = ?",
                (
                    root_id,
                    relative,
                    asset_id,
                    size,
                    mtime,
                    version,
                    scan is None,
                    previous,
                ),
            )
            connection.commit()

    def _validate_storage(self) -> None:
        owned = (self.library_root, self.root, self.original_root, self.thumbnail_root)
        try:
            configured = self.settings.library_root.expanduser().resolve()
            valid = configured == self.library_root and all(
                path.resolve() == path
                and not path.is_symlink()
                and (not path.exists() or path.is_dir())
                for path in owned
            )
        except (OSError, RuntimeError) as error:
            raise GalleryError(str(error)) from error
        if not valid:
            message = "画廊派生目录已被替换或指向库外，已停止写入"
            raise GalleryError(message)

    def _validate_storage_path(self, path: Path) -> None:
        self._validate_storage()
        if (
            path.parent not in {self.original_root, self.thumbnail_root}
            or path.is_symlink()
            or path.resolve() != path
        ):
            message = "画廊派生文件路径越界或已被替换，已停止写入"
            raise GalleryError(message)

    @contextmanager
    def _owned_directory(self, parent: Path) -> Iterator[int | None]:
        # POSIX pins each owned directory without following replaced directory symlinks.
        if os.open not in os.supports_dir_fd or not hasattr(os, "O_DIRECTORY"):
            yield None
            return
        flags = os.O_RDONLY | os.O_DIRECTORY | getattr(os, "O_NOFOLLOW", 0)
        with ExitStack() as stack:
            descriptor = os.open(self.library_root, flags)
            stack.callback(os.close, descriptor)
            for name in ("gallery", parent.name):
                descriptor = os.open(name, flags, dir_fd=descriptor)
                stack.callback(os.close, descriptor)
            yield descriptor

    def _write_owned_bytes(self, path: Path, raw: bytes) -> None:
        self._validate_storage_path(path)
        temporary = path.with_name(f".{path.name}.{uuid4().hex}.tmp")
        self._validate_storage_path(temporary)
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
        try:
            with self._owned_directory(path.parent) as directory:
                created = False
                try:
                    descriptor = os.open(
                        temporary.name if directory is not None else temporary,
                        flags,
                        0o600,
                        dir_fd=directory,
                    )
                    created = True
                    with os.fdopen(descriptor, "wb") as stream:
                        stream.write(raw)
                    self._validate_storage_path(path)
                    self._validate_storage_path(temporary)
                    if directory is not None:
                        opened = os.fstat(directory)
                        current = path.parent.stat()
                        if (opened.st_dev, opened.st_ino) != (current.st_dev, current.st_ino):
                            message = "画廊派生目录在写入期间发生变化，已停止写入"
                            raise GalleryError(message)
                        os.replace(
                            temporary.name, path.name, src_dir_fd=directory, dst_dir_fd=directory
                        )
                    else:
                        temporary.replace(path)
                finally:
                    if created and directory is not None:
                        with suppress(FileNotFoundError):
                            os.unlink(temporary.name, dir_fd=directory)
                    elif created:
                        # Never clean up through a directory that was swapped to a symlink.
                        self._validate_storage_path(temporary)
                        temporary.unlink(missing_ok=True)
        except OSError as error:
            raise GalleryError(str(error)) from error

    @staticmethod
    def _origins_by_asset(
        connection: sqlite3.Connection, asset_ids: list[str]
    ) -> dict[str, list[sqlite3.Row]]:
        grouped: dict[str, list[sqlite3.Row]] = {}
        for row in connection.execute(
            """SELECT o.*, r.path, r.label FROM gallery_origins o
               LEFT JOIN gallery_roots r ON r.root_id = o.root_id
               WHERE o.asset_id IN (SELECT value FROM json_each(?))
               ORDER BY o.asset_id, o.root_id, o.relative_path""",
            (json.dumps(asset_ids),),
        ):
            grouped.setdefault(row["asset_id"], []).append(row)
        return grouped

    def resolve_asset_path(self, asset_id: str, variant: str = "original") -> Path | None:
        with self.connect() as connection:
            if variant == "thumbnail":
                row = connection.execute(
                    "SELECT image_json FROM gallery_assets WHERE asset_id = ?", (asset_id,)
                ).fetchone()
                if row is None:
                    return None
                return _safe_child(
                    self.thumbnail_root, json.loads(row["image_json"])["thumbnail_name"]
                )
            if variant != "original":
                return None
            origins = self._origins_by_asset(connection, [asset_id]).get(asset_id, [])
        return self._resolve_original(origins)

    def _resolve_original(self, origins: list[sqlite3.Row]) -> Path | None:
        for origin in origins:
            if origin["missing"]:
                continue
            root = Path(origin["path"]) if origin["root_id"] else self.original_root
            candidate = _safe_child(root, origin["relative_path"])
            if candidate is None:
                continue
            try:
                stat = candidate.stat()
            except OSError:
                continue
            if (stat.st_size, stat.st_mtime_ns) == (origin["size_bytes"], origin["mtime_ns"]):
                return candidate
        return None

    def read_asset(self, asset_id: str) -> dict[str, Any]:
        return self.require_asset(asset_id)

    def iter_assets(self) -> Iterator[dict[str, Any]]:
        offset = 0
        while True:
            page = self.list_assets(offset=offset, limit=200)
            yield from page["items"]
            offset += len(page["items"])
            if offset >= page["total"] or not page["items"]:
                return

    def record_generation(self, asset_id: str, provenance: Mapping[str, Any]) -> None:
        with self.connect() as connection:
            row = connection.execute(
                "SELECT image_json FROM gallery_assets WHERE asset_id=?", (asset_id,)
            ).fetchone()
            if row is None:
                raise KeyError(asset_id)
            image = json.loads(row["image_json"])
            records = image.get("hub_generations", [])
            if image.get("hub_generation") and not records:
                records = [image["hub_generation"]]
            if not any(item.get("job_id") == provenance.get("job_id") for item in records):
                records.append(dict(provenance))
            image["hub_generations"] = records
            image["hub_generation"] = dict(provenance)
            connection.execute(
                "UPDATE gallery_assets SET image_json=?, updated_at=? WHERE asset_id=?",
                (_dump(image), _now(), asset_id),
            )
            connection.commit()

    def link_project(self, asset_id: str, project: Mapping[str, Any]) -> dict[str, Any]:
        asset = self.require_asset(asset_id)
        with self.connect() as connection:
            row = connection.execute(
                "SELECT image_json FROM gallery_assets WHERE asset_id = ?", (asset_id,)
            ).fetchone()
            image = json.loads(row["image_json"])
            image["project_snapshot"] = {
                "project_id": project["project_id"],
                "revision": project.get("revision", 1),
                "title": project.get("title", ""),
                "target_profile": project.get("target_profile", ""),
                "generation": project.get("generation", {}),
                "slots": project.get("slots", {}),
                "test_notes": project.get("test_notes", ""),
                "linked_at": _now(),
                "source_sha256": asset["sha256"],
            }
            connection.execute(
                "UPDATE gallery_assets SET project_id = ?, image_json = ?, updated_at = ? "
                "WHERE asset_id = ?",
                (project["project_id"], _dump(image), _now(), asset_id),
            )
            connection.commit()
        return self.require_asset(asset_id)
