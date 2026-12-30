"""Serve source media and project results through their validated paths."""

from __future__ import annotations

from typing import TYPE_CHECKING

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, Response

from prompt_hub.local_sources import NAI_RECIPE_SOURCES
from prompt_hub.media import media_type_for, nai_thumbnail, resolve_media_path
from prompt_hub.result_assets import find_result_asset
from prompt_hub.result_media import resolve_result_image

if TYPE_CHECKING:
    from prompt_hub.config import Settings
    from prompt_hub.creative import (
        CreativeStore,
    )


def create_media_router(active_settings: Settings, creative_store: CreativeStore) -> APIRouter:
    router = APIRouter()

    @router.get(
        "/media/{source_id}/{variant}/{relative_path:path}",
        response_class=FileResponse,
        include_in_schema=False,
    )
    def media(source_id: str, variant: str, relative_path: str) -> Response:
        return _media_response(active_settings, source_id, variant, relative_path)

    @router.get(
        "/result-media/{project_id}/{variant}/{asset_id}",
        response_class=FileResponse,
        include_in_schema=False,
    )
    def result_media(project_id: str, variant: str, asset_id: str) -> FileResponse:
        project = creative_store.get_project(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Result image not found")
        asset = find_result_asset(project, asset_id)
        if asset is None:
            raise HTTPException(status_code=404, detail="Result image not found")
        stored_key = "original_name" if variant == "original" else "thumbnail_name"
        path = resolve_result_image(
            active_settings,
            project_id=project_id,
            variant=variant,
            stored_name=str(asset.get(stored_key, "")),
        )
        if path is None:
            raise HTTPException(status_code=404, detail="Result image not found")
        return FileResponse(path, media_type=media_type_for(path))

    return router


def _media_response(
    settings: Settings,
    source_id: str,
    variant: str,
    relative_path: str,
) -> Response:
    path = resolve_media_path(settings, source_id, variant, relative_path)
    if path is None:
        raise HTTPException(status_code=404, detail="Media not found")
    if source_id in NAI_RECIPE_SOURCES and variant == "thumbnail":
        data = nai_thumbnail(path)
        if data is None:
            raise HTTPException(status_code=404, detail="Preview unavailable")
        return Response(
            data, media_type="image/webp", headers={"Cache-Control": "private, no-store"}
        )
    return FileResponse(path, media_type=media_type_for(path))
