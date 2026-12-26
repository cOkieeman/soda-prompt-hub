"""Local-only lookups and non-persistent previews for the creation canvas."""

from __future__ import annotations

import ipaddress
import json
import os
from functools import lru_cache
from pathlib import Path
from typing import TYPE_CHECKING, Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse

from prompt_hub.studio_prompts import expand_fields
from prompt_hub.studio_store import StudioError, normalize_recipe, recipe_defaults
from prompt_hub.studio_wildcard_v2_tags import (
    impact_txt_files,
    impact_wildcard_roots,
    owned_pool_root,
)

if TYPE_CHECKING:
    from prompt_hub.studio_service import StudioService

_MAX_PARTS = 8
_MAX_LENGTH = 31900
_MAX_FILTER = 2000
_DATASET_DEPTH = 5


def _local(request: Request) -> None:
    host = request.client.host if request.client else ""
    try:
        allowed = ipaddress.ip_address(host).is_loopback
    except ValueError:
        allowed = False
    if not allowed or request.headers.get("sec-fetch-site", "same-origin") not in (
        "same-origin",
        "none",
    ):
        raise HTTPException(403, "僅限本機使用動作參考")


def _pose_root() -> Path:
    setting = os.environ.get("SODA_POSE_ROOT")
    if setting:
        return Path(setting).expanduser().resolve()
    root = owned_pool_root()
    if root and len(root.parents) >= _DATASET_DEPTH:
        return root.parents[_DATASET_DEPTH - 1] / "01_公共资料" / "ai-pose-library"
    raise HTTPException(404, "未連接白模庫，請設定 SODA_POSE_ROOT")


@lru_cache(maxsize=2)
def _catalog(path: Path, _mtime: int) -> tuple[list[dict], dict]:
    groups: dict[str, dict] = {}
    images = {}
    for item in json.loads(path.read_text("utf-8-sig"))["items"]:
        key, angle = item["id"].rsplit("_", 1)
        group = groups.setdefault(
            key,
            {
                "id": key,
                "name": item["name"],
                "category": item["category"],
                "series": item["series"],
                "angles": [],
            },
        )
        group["angles"].append(angle)
        images[item["id"]] = item
    return list(groups.values()), images


def _poses() -> tuple[list[dict], dict]:
    path = _pose_root() / "data/catalog.json"
    try:
        return _catalog(path, path.stat().st_mtime_ns)
    except (OSError, KeyError, ValueError, TypeError) as exc:
        raise HTTPException(404, "無法讀取白模動作庫，請檢查 SODA_POSE_ROOT") from exc


def draw_routes(service: StudioService) -> APIRouter:
    router = APIRouter(prefix="/draw-panel")

    @router.get("/poses")
    def poses(request: Request) -> list[dict]:
        _local(request)
        return _poses()[0]

    @router.get("/poses/{identifier}")
    def pose_image(request: Request, identifier: str, *, full: bool = False) -> FileResponse:
        _local(request)
        item = _poses()[1].get(identifier)
        if not item:
            raise HTTPException(404)
        root = _pose_root().resolve()
        file = (root / item["image" if full else "thumbnail"]).resolve()
        if (
            not file.is_relative_to(root / "assets")
            or not file.is_file()
            or file.suffix.lower() != (".png" if full else ".jpg")
        ):
            raise HTTPException(404)
        return FileResponse(
            file,
            headers={
                "Cache-Control": "private, no-store",
                "Cross-Origin-Resource-Policy": "same-origin",
            },
        )

    @router.get("/pools")
    def pools() -> dict:
        paths = impact_wildcard_roots(service.providers.public()["comfy_root"])
        keys = sorted(impact_txt_files(paths))
        personal = [row["name"] for row in service.store.wordlists() if row["content"].strip()]
        return {"keys": keys, "personal": personal}

    @router.post("/preview")
    def preview(values: dict[str, Any]) -> dict:
        seed, parts, raffle, options = _validate(values)
        separator = "\u001f"
        recipe = normalize_recipe(
            {
                "body": separator.join(x.replace(separator, "") for x in parts),
                "text_mode": "raffle" if raffle is not None else "wildcard",
                "raffle": options,
            }
        )
        config = service.providers.public()
        result = expand_fields(
            service.store, recipe, text_seed=seed, config=config, local_only=True
        )
        pieces = result["body"].split(separator)
        if len(pieces) != len(parts) or not any(x.strip() for x in pieces):
            msg = "沒有符合條件的詞，請調整選項"
            raise StudioError(msg)
        return {"pieces": pieces}

    return router


def _validate(values: dict[str, Any]) -> tuple[int, list[str], dict | None, dict]:
    seed = values.get("seed")
    parts = values.get("parts")
    if (
        type(seed) is not int
        or not 0 <= seed < 2**53
        or not isinstance(parts, list)
        or not 1 <= len(parts) <= _MAX_PARTS
        or not all(isinstance(x, str) for x in parts)
        or len("\n".join(parts)) > _MAX_LENGTH
    ):
        raise HTTPException(422, "抽詞內容或種子無效")
    raffle = values.get("raffle")
    options = recipe_defaults()["raffle"]
    if raffle is not None:
        if not isinstance(raffle, dict) or any(
            k not in options
            or type(v) is not type(options[k])
            or (isinstance(v, str) and len(v) > _MAX_FILTER)
            for k, v in raffle.items()
        ):
            raise HTTPException(422, "Raffle 設定無效")
        options.update(raffle)
        if not any(v for k, v in options.items() if k.startswith("use_")):
            raise HTTPException(422, "至少選擇一種分級")
    return seed, parts, raffle, options
