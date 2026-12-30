"""Creative projects, result review, recipes and model assistance."""

from __future__ import annotations

from typing import TYPE_CHECKING, Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

from prompt_hub.creative import (
    CreativeProjectConflictError,
    CreativeStore,
    apply_iteration_suggestions,
    apply_result_review,
    compile_prompt,
    export_project,
    iteration_context,
    next_iteration_values,
)
from prompt_hub.library_visuals import attach_sourcing_visuals
from prompt_hub.local_model import (
    LocalModelError,
    analyze_result_image,
    expand_sourcing_queries,
    list_local_models,
    organize_slots,
)
from prompt_hub.result_assets import find_result_asset
from prompt_hub.result_media import ResultImageError, resolve_result_image, store_result_image
from prompt_hub.sourcing import source_candidates

if TYPE_CHECKING:
    from collections.abc import Mapping

    from prompt_hub.config import Settings
    from prompt_hub.database import PromptDatabase
    from prompt_hub.model_connections import ModelConnectionStore


class CreativeProjectInput(BaseModel):
    title: str = Field(default="未命名绘图项目", max_length=160)
    brief_zh: str = Field(default="", max_length=6000)
    safety_mode: Literal["sfw", "suggestive", "adult", "explicit-adult"] = "sfw"
    target_profile: Literal["anima", "krea2", "moss", "h3"] = "anima"
    character_id: str = Field(default="", max_length=300)
    slots: dict[str, str] = Field(default_factory=dict)
    slot_locks: dict[str, bool] = Field(default_factory=dict)
    references: list[dict[str, Any]] = Field(default_factory=list, max_length=100)
    generation: dict[str, Any] = Field(default_factory=dict)
    lineage: dict[str, Any] = Field(default_factory=dict)
    test_notes: str = Field(default="", max_length=6000)


class CreativeProjectUpdate(BaseModel):
    expected_revision: int | None = Field(default=None, ge=1)
    title: str | None = Field(default=None, max_length=160)
    brief_zh: str | None = Field(default=None, max_length=6000)
    safety_mode: Literal["sfw", "suggestive", "adult", "explicit-adult"] | None = None
    target_profile: Literal["anima", "krea2", "moss", "h3"] | None = None
    character_id: str | None = Field(default=None, max_length=300)
    slots: dict[str, str] | None = None
    slot_locks: dict[str, bool] | None = None
    references: list[dict[str, Any]] | None = Field(default=None, max_length=100)
    generation: dict[str, Any] | None = None
    lineage: dict[str, Any] | None = None
    test_notes: str | None = Field(default=None, max_length=6000)


class CreativeCompileInput(CreativeProjectInput):
    profile_id: Literal["anima", "krea2", "moss", "h3"] | None = None


class RecipeInput(BaseModel):
    project_id: str = Field(min_length=1, max_length=160)
    name: str = Field(default="", max_length=160)
    favorite: bool = False


class LocalAssistInput(BaseModel):
    brief: str = Field(min_length=1, max_length=6000)
    slots: dict[str, str] = Field(default_factory=dict)
    slot_locks: dict[str, bool] = Field(default_factory=dict)
    model: str = Field(min_length=1, max_length=400)
    target_profile: Literal["anima", "krea2"] = "anima"


class CreativeSourcingInput(BaseModel):
    brief: str = Field(min_length=1, max_length=6000)
    slots: dict[str, str] = Field(default_factory=dict)
    slot_locks: dict[str, bool] = Field(default_factory=dict)
    safety_mode: Literal["sfw", "suggestive", "adult", "explicit-adult"] = "sfw"
    query_hints: dict[str, list[str]] = Field(default_factory=dict)
    limit_per_slot: int = Field(default=6, ge=2, le=10)


class CreativeSourcingExpandInput(BaseModel):
    brief: str = Field(min_length=1, max_length=6000)
    slots: dict[str, str] = Field(default_factory=dict)
    slot_locks: dict[str, bool] = Field(default_factory=dict)
    model: str = Field(min_length=1, max_length=400)


class CreativeImageAnalysisInput(BaseModel):
    model: str = Field(min_length=1, max_length=400)


class CreativeRevisionInput(BaseModel):
    expected_revision: int | None = Field(default=None, ge=1)


class CreativeReviewApplyInput(CreativeRevisionInput):
    analysis: dict[str, Any]
    fill_empty_slots: bool = False


class CreativeReviewBranchInput(CreativeRevisionInput):
    analysis: dict[str, Any]


def create_creative_router(
    creative_store: CreativeStore,
    database: PromptDatabase,
    active_settings: Settings,
    model_connections: ModelConnectionStore,
) -> APIRouter:
    router = APIRouter()

    _register_projects(router, creative_store)
    _register_project_edits(router, creative_store)
    _register_results(router, creative_store, active_settings, model_connections)
    _register_result_review(router, creative_store)
    _register_recipes(router, creative_store)
    _register_assistance(router, database, model_connections)
    return router


def _require_project(creative_store: CreativeStore, project_id: str) -> dict[str, Any]:
    project = creative_store.get_project(project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Creative project not found")
    return project


def _require_result(project: dict[str, Any], asset_id: str) -> dict[str, Any]:
    asset = find_result_asset(project, asset_id)
    if asset is None:
        raise HTTPException(status_code=404, detail="Result image not found")
    return asset


def _register_projects(router: APIRouter, creative_store: CreativeStore) -> None:
    @router.get("/api/creative/projects")
    def list_creative_projects(
        limit: Annotated[int, Query(ge=1, le=100)] = 30,
    ) -> list[dict[str, Any]]:
        return creative_store.list_projects(limit=limit)

    @router.post("/api/creative/projects", status_code=201)
    def create_creative_project(payload: CreativeProjectInput) -> dict[str, Any]:
        return creative_store.create_project(payload.model_dump())

    @router.get("/api/creative/projects/{project_id}")
    def get_creative_project(project_id: str) -> dict[str, Any]:
        return _require_project(creative_store, project_id)

    @router.get("/api/creative/projects/{project_id}/iteration")
    def get_creative_iteration(project_id: str) -> dict[str, Any]:
        project = _require_project(creative_store, project_id)
        parent_id = str(project.get("lineage", {}).get("parent_project_id", "")).strip()
        parent = creative_store.get_project(parent_id) if parent_id else None
        return iteration_context(project, parent)

    @router.post("/api/creative/projects/{project_id}/iteration/apply")
    def apply_creative_iteration(
        project_id: str, payload: CreativeRevisionInput | None = None
    ) -> dict[str, Any]:
        project = _require_project(creative_store, project_id)
        _check_creative_revision(project, payload.expected_revision if payload else None)
        proposal = apply_iteration_suggestions(project)
        applied_slots = proposal.pop("applied_slots")
        if applied_slots:
            try:
                project = creative_store.update_project(
                    project_id, proposal, expected_revision=project["revision"]
                )
            except CreativeProjectConflictError as error:
                raise HTTPException(status_code=409, detail=str(error)) from error
        parent_id = str(project.get("lineage", {}).get("parent_project_id", "")).strip()
        parent = creative_store.get_project(parent_id) if parent_id else None
        return {
            "project": project,
            "applied_slots": applied_slots,
            "iteration": iteration_context(project, parent),
        }


def _register_project_edits(router: APIRouter, creative_store: CreativeStore) -> None:
    @router.put("/api/creative/projects/{project_id}")
    def update_creative_project(
        project_id: str,
        payload: CreativeProjectUpdate,
    ) -> dict[str, Any]:
        values = {
            key: value
            for key, value in payload.model_dump(
                exclude_unset=True, exclude={"expected_revision"}
            ).items()
            if value is not None
        }
        try:
            return creative_store.update_project(
                project_id,
                values,
                preserve_results=True,
                expected_revision=payload.expected_revision,
            )
        except CreativeProjectConflictError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        except KeyError as error:
            raise HTTPException(status_code=404, detail="Creative project not found") from error

    @router.post("/api/creative/compile")
    def compile_creative_prompt(payload: CreativeCompileInput) -> dict[str, Any]:
        values = payload.model_dump(exclude={"profile_id"})
        return compile_prompt(values, payload.profile_id)

    @router.get("/api/creative/projects/{project_id}/export")
    def export_creative_project(project_id: str) -> dict[str, Any]:
        project = _require_project(creative_store, project_id)
        return export_project(project)


def _register_results(
    router: APIRouter,
    creative_store: CreativeStore,
    active_settings: Settings,
    model_connections: ModelConnectionStore,
) -> None:
    @router.post("/api/creative/projects/{project_id}/results", status_code=201)
    async def upload_creative_result(
        project_id: str,
        request: Request,
        filename: Annotated[str, Query(min_length=1, max_length=180)] = "result.png",
        expected_revision: Annotated[int | None, Query(ge=1)] = None,
    ) -> dict[str, Any]:
        project = _require_project(creative_store, project_id)
        _check_creative_revision(project, expected_revision)
        try:
            asset = store_result_image(
                active_settings,
                project_id=project_id,
                filename=filename,
                raw=await request.body(),
                safety_mode=str(project["safety_mode"]),
            )
        except ResultImageError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        generation = dict(project.get("generation", {}))
        current_assets = generation.get("result_assets", [])
        assets = list(current_assets) if isinstance(current_assets, list) else []
        assets.append(asset)
        generation["result_assets"] = assets
        try:
            updated = creative_store.update_project(
                project_id, {"generation": generation}, expected_revision=project["revision"]
            )
        except CreativeProjectConflictError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        return {"asset": asset, "project": updated}

    @router.post("/api/creative/projects/{project_id}/results/{asset_id}/analyze")
    def analyze_creative_result(
        project_id: str,
        asset_id: str,
        payload: CreativeImageAnalysisInput,
    ) -> dict[str, Any]:
        project = _require_project(creative_store, project_id)
        asset = _require_result(project, asset_id)
        path = resolve_result_image(
            active_settings,
            project_id=project_id,
            variant="original",
            stored_name=str(asset.get("original_name", "")),
        )
        if path is None:
            raise HTTPException(status_code=404, detail="Result image file not found")
        try:
            return analyze_result_image(
                image_path=path,
                project=project,
                model=payload.model,
                connections=model_connections,
            )
        except LocalModelError as error:
            raise HTTPException(status_code=503, detail=str(error)) from error


def _register_result_review(router: APIRouter, creative_store: CreativeStore) -> None:
    @router.post("/api/creative/projects/{project_id}/results/{asset_id}/apply")
    def apply_creative_result_review(
        project_id: str,
        asset_id: str,
        payload: CreativeReviewApplyInput,
    ) -> dict[str, Any]:
        project = _require_project(creative_store, project_id)
        _check_creative_revision(project, payload.expected_revision)
        if find_result_asset(project, asset_id) is None:
            raise HTTPException(status_code=404, detail="Result image not found")
        values = apply_result_review(
            project,
            payload.analysis,
            fill_empty_slots=payload.fill_empty_slots,
        )
        try:
            return creative_store.update_project(
                project_id, values, expected_revision=project["revision"]
            )
        except CreativeProjectConflictError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error

    @router.post(
        "/api/creative/projects/{project_id}/results/{asset_id}/branch",
        status_code=201,
    )
    def branch_creative_result_review(
        project_id: str,
        asset_id: str,
        payload: CreativeReviewBranchInput,
    ) -> dict[str, Any]:
        project = _require_project(creative_store, project_id)
        _check_creative_revision(project, payload.expected_revision)
        asset = _require_result(project, asset_id)
        values = next_iteration_values(project, asset, payload.analysis)
        return creative_store.create_project(values)


def _register_recipes(router: APIRouter, creative_store: CreativeStore) -> None:
    @router.get("/api/creative/recipes")
    def list_creative_recipes(
        limit: Annotated[int, Query(ge=1, le=100)] = 30,
    ) -> list[dict[str, Any]]:
        return creative_store.list_recipes(limit=limit)

    @router.post("/api/creative/recipes", status_code=201)
    def save_creative_recipe(payload: RecipeInput) -> dict[str, Any]:
        try:
            return creative_store.save_recipe(
                payload.project_id,
                payload.name,
                favorite=payload.favorite,
            )
        except KeyError as error:
            raise HTTPException(status_code=404, detail="Creative project not found") from error


def _register_assistance(
    router: APIRouter, database: PromptDatabase, model_connections: ModelConnectionStore
) -> None:
    @router.get("/api/local-models")
    def local_models() -> dict[str, Any]:
        try:
            return {"available": True, "models": list_local_models()}
        except LocalModelError as error:
            return {"available": False, "models": [], "message": str(error)}

    @router.post("/api/creative/assist")
    def assist_creative_project(payload: LocalAssistInput) -> dict[str, Any]:
        try:
            return organize_slots(
                brief=payload.brief,
                slots=payload.slots,
                locks=payload.slot_locks,
                model=payload.model,
                target_profile=payload.target_profile,
                connections=model_connections,
            )
        except LocalModelError as error:
            raise HTTPException(status_code=503, detail=str(error)) from error

    @router.post("/api/creative/source")
    def source_creative_materials(payload: CreativeSourcingInput) -> dict[str, Any]:
        result = source_candidates(
            database,
            brief=payload.brief,
            safety_mode=payload.safety_mode,
            slots=payload.slots,
            locks=payload.slot_locks,
            query_hints=payload.query_hints,
            limit_per_slot=payload.limit_per_slot,
        )
        attach_sourcing_visuals(result, payload.safety_mode)
        return result

    @router.post("/api/creative/source/expand")
    def expand_creative_sourcing(payload: CreativeSourcingExpandInput) -> dict[str, Any]:
        try:
            return expand_sourcing_queries(
                brief=payload.brief,
                slots=payload.slots,
                locks=payload.slot_locks,
                model=payload.model,
                connections=model_connections,
            )
        except LocalModelError as error:
            raise HTTPException(status_code=503, detail=str(error)) from error


def _check_creative_revision(project: Mapping[str, Any], expected_revision: int | None) -> None:
    if expected_revision is not None and project["revision"] != expected_revision:
        raise HTTPException(status_code=409, detail="项目已改变, 请重新读取后再确认操作")
