"""Library search, favorites and NovelAI recipe groups."""

from __future__ import annotations

from typing import TYPE_CHECKING, Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from prompt_hub.library_visuals import attach_visual_urls

if TYPE_CHECKING:
    from prompt_hub.database import PromptDatabase


class MarkUpdate(BaseModel):
    source_id: str = Field(min_length=1, max_length=120)
    external_id: str = Field(min_length=1, max_length=600)
    favorite: bool = False
    rating: int | None = Field(default=None, ge=1, le=5)
    note: str = Field(default="", max_length=1200)


class NaiRecipeKey(BaseModel):
    source_id: Literal["nai-korean", "nai-whiteboard"]
    external_id: str = Field(min_length=1, max_length=600)


class NaiRecipeGroup(NaiRecipeKey):
    group: str = Field(max_length=40, pattern=r"^[^\x00-\x1f\x7f]*$")


def create_library_router(database: PromptDatabase) -> APIRouter:
    router = APIRouter()

    _register_search(router, database)
    _register_nai_activity(router, database)
    return router


def _register_search(router: APIRouter, database: PromptDatabase) -> None:
    @router.get("/api/stats")
    def stats() -> dict[str, Any]:
        return database.stats()

    @router.get("/api/sources")
    def sources() -> list[dict[str, Any]]:
        return database.list_sources()

    @router.get("/api/search")
    def search(
        *,
        query: str = "",
        kind: str = "",
        source_id: str = "",
        model_family: str = "",
        safety: str = "",
        favorites_only: bool = False,
        has_visual: bool = False,
        category: str = "",
        hair_color: str = "",
        eye_color: str = "",
        artist: Annotated[str, Query(max_length=200)] = "",
        low_step_only: bool = False,
        nai_recent: bool = False,
        nai_group: Annotated[str | None, Query(max_length=40)] = None,
        limit: Annotated[int, Query(ge=1, le=50)] = 20,
        offset: Annotated[int, Query(ge=0)] = 0,
    ) -> dict[str, Any]:
        results, total = database.search_page(
            query,
            kind=kind,
            source_id=source_id,
            model_family=model_family,
            safety=safety,
            favorites_only=favorites_only,
            has_visual=has_visual,
            category=category,
            hair_color=hair_color,
            eye_color=eye_color,
            artist=artist,
            low_step_only=low_step_only,
            nai_recent=nai_recent,
            nai_group=nai_group,
            limit=limit,
            offset=offset,
        )
        attach_visual_urls(results, safety)
        return {
            "query": query,
            "count": len(results),
            "total": total,
            "offset": offset,
            "results": results,
        }

    @router.put("/api/marks")
    def save_mark(update: MarkUpdate) -> dict[str, Any]:
        return _save_mark(database, update)


def _register_nai_activity(router: APIRouter, database: PromptDatabase) -> None:
    @router.get("/api/nai-recipes/groups")
    def nai_groups(
        source_id: Literal["nai-recipes", "nai-korean", "nai-whiteboard"] = "nai-recipes",
    ) -> list[dict[str, Any]]:
        return database.nai_groups(source_id)

    @router.post("/api/nai-recipes/use")
    def record_nai_use(item: NaiRecipeKey) -> dict[str, bool]:
        try:
            database.save_nai_activity(item.source_id, item.external_id)
        except KeyError as error:
            raise HTTPException(404, "配方不存在") from error
        return {"recorded": True}

    @router.put("/api/nai-recipes/group")
    def save_nai_group(item: NaiRecipeGroup) -> dict[str, str]:
        try:
            database.save_nai_activity(item.source_id, item.external_id, group=item.group)
        except KeyError as error:
            raise HTTPException(404, "配方不存在") from error
        except ValueError as error:
            raise HTTPException(409, str(error)) from error
        return {"nai_group": item.group.strip()}


def _save_mark(database: PromptDatabase, update: MarkUpdate) -> dict[str, Any]:
    try:
        return database.save_mark(
            source_id=update.source_id,
            external_id=update.external_id,
            favorite=update.favorite,
            rating=update.rating,
            note=update.note,
        )
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Entry not found") from error
