"""OC Manager imports, character and world lookups."""

from __future__ import annotations

from typing import TYPE_CHECKING, Annotated, Any

from fastapi import APIRouter, HTTPException, Query, Request

from prompt_hub.oc_manager import archive_import, build_oc_creative_seed, parse_oc_manager_json

if TYPE_CHECKING:
    from prompt_hub.config import Settings
    from prompt_hub.database import PromptDatabase

MAX_OC_IMPORT_BYTES = 25 * 1024 * 1024


def create_oc_router(active_settings: Settings, database: PromptDatabase) -> APIRouter:
    router = APIRouter()

    @router.post("/api/oc-manager/import")
    async def import_oc_manager_json(
        request: Request,
        filename: Annotated[str, Query(min_length=1, max_length=180)] = "oc-manager-export.json",
    ) -> dict[str, Any]:
        raw = await request.body()
        return _import_oc_manager(active_settings, database, filename, raw)

    @router.get("/api/oc-manager/characters")
    def search_oc_characters(
        query: str = "",
        world: str = "",
        limit: Annotated[int, Query(ge=1, le=50)] = 30,
    ) -> dict[str, Any]:
        results = database.search_oc_characters(query, world=world, limit=limit)
        return {"query": query, "count": len(results), "results": results}

    @router.get("/api/oc-manager/characters/{character_id}")
    def get_oc_character(character_id: str) -> dict[str, Any]:
        result = database.get_oc_character(character_id)
        if result is None:
            raise HTTPException(status_code=404, detail="Character not found")
        return result

    @router.get("/api/oc-manager/characters/{character_id}/creative-seed")
    def get_oc_character_creative_seed(character_id: str) -> dict[str, Any]:
        result = database.get_oc_character(character_id)
        if result is None:
            raise HTTPException(status_code=404, detail="Character not found")
        world = str(result.get("world", "")).strip()
        lore_results = database.search_oc_lore(world=world, limit=1) if world else []
        lore = lore_results[0].get("lore", {}) if lore_results else {}
        return build_oc_creative_seed(
            result["profile"],
            prompts=result.get("prompts", []),
            lore=lore,
        )

    @router.get("/api/oc-manager/worlds")
    def list_oc_worlds() -> list[dict[str, Any]]:
        return database.list_oc_worlds()

    @router.get("/api/oc-manager/lore")
    def search_oc_lore(
        query: str = "",
        world: str = "",
        limit: Annotated[int, Query(ge=1, le=20)] = 10,
    ) -> dict[str, Any]:
        results = database.search_oc_lore(query, world=world, limit=limit)
        return {"query": query, "count": len(results), "results": results}

    return router


def _import_oc_manager(
    settings: Settings,
    database: PromptDatabase,
    filename: str,
    raw: bytes,
) -> dict[str, Any]:
    if len(raw) > MAX_OC_IMPORT_BYTES:
        raise HTTPException(status_code=413, detail="OC Manager JSON exceeds 25 MiB")
    try:
        bundle = parse_oc_manager_json(raw)
        archived_path, digest = archive_import(settings.library_root, filename, raw)
        result = database.import_oc_manager(
            bundle,
            source_file=str(archived_path),
            import_hash=digest,
        )
    except (TypeError, ValueError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return {"status": "imported", **result}
