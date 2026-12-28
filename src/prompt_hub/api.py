from __future__ import annotations

import os
import re
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import quote, urlsplit

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from pydantic import BaseModel, Field

from prompt_hub import __version__
from prompt_hub.agent_workbench import AgentWorkbench, create_agent_router
from prompt_hub.artist_pipeline import ArtistPipeline
from prompt_hub.background_jobs import BackgroundJobRunner, BackgroundJobStore
from prompt_hub.comfy_results import ComfyResultStore
from prompt_hub.comfy_routes import create_comfy_router
from prompt_hub.compute_bridge import compute_contract
from prompt_hub.config import DEFAULT_TAGGER_MODEL_ID, TAGGER_MODELS, Settings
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
from prompt_hub.database import PromptDatabase
from prompt_hub.dataset_curation import DatasetCurationStore
from prompt_hub.dataset_routes import create_dataset_router
from prompt_hub.dataset_workspace import ARCHIVE_JOB_TYPE, DatasetWorkspaceStore
from prompt_hub.embedding_index import EmbeddingIndexStore
from prompt_hub.embedding_routes import create_embedding_router
from prompt_hub.gallery import GalleryError, GalleryStore
from prompt_hub.gallery_routes import create_gallery_router
from prompt_hub.hybrid_search import HybridSearchService
from prompt_hub.importers import import_report
from prompt_hub.local_model import (
    LocalModelError,
    analyze_result_image,
    draft_krea2_caption,
    expand_sourcing_queries,
    list_local_models,
    organize_slots,
    revise_caption_with_model,
)
from prompt_hub.local_sources import NAI_RECIPE_SOURCES
from prompt_hub.local_style_library import LocalStyleLibrary, create_local_style_router
from prompt_hub.local_visual import (
    LocalVisualEncoder,
    LocalVisualIndexService,
    bundled_visual_model_descriptor,
)
from prompt_hub.lora_projects import LoraProjectStore
from prompt_hub.lora_routes import create_lora_router
from prompt_hub.maintenance import BackupManager
from prompt_hub.maintenance_routes import backup_job, create_maintenance_router
from prompt_hub.media import media_type_for, nai_thumbnail, resolve_media_path
from prompt_hub.model_connections import MODEL_REF_PATTERN, ModelConnectionStore
from prompt_hub.model_routes import create_model_router
from prompt_hub.oc_manager import archive_import, build_oc_creative_seed, parse_oc_manager_json
from prompt_hub.online_gallery import OnlineGallery, create_online_gallery_router
from prompt_hub.optional_model_routes import create_optional_model_router
from prompt_hub.optional_models import OptionalModelInstaller
from prompt_hub.project_journey import ProjectJourneyServices, create_project_journey_router
from prompt_hub.release_info import release_channel, system_version_info
from prompt_hub.remote_nodes import RemoteNodeStore
from prompt_hub.remote_routes import create_remote_router
from prompt_hub.result_assets import find_result_asset
from prompt_hub.result_media import ResultImageError, resolve_result_image, store_result_image
from prompt_hub.scene_planning import ScenePlanStore
from prompt_hub.scene_routes import create_scene_router
from prompt_hub.search_routes import create_search_router
from prompt_hub.source_routes import create_source_router
from prompt_hub.source_sync import SourceSyncService
from prompt_hub.sourcing import allowed_safety_levels, source_candidates
from prompt_hub.studio_captions import StudioCaptioner
from prompt_hub.studio_providers import ImageProviderStore
from prompt_hub.studio_routes import create_studio_router
from prompt_hub.studio_service import StudioService
from prompt_hub.studio_store import StudioError, StudioStore
from prompt_hub.tag_completion_routes import create_tag_completion_router
from prompt_hub.tag_completions import TAG_DOWNLOAD_JOB_TYPE, TagCompletionStore
from prompt_hub.tag_locale import (
    TagLocaleCache,
    TagLocaleError,
    localize_tags,
    make_model_translator,
    tag_catalog,
    translate_caption_with_model,
)
from prompt_hub.visual_assets import VisualAssetCatalog
from prompt_hub.visual_model import (
    VisualModelConfigStore,
    VisualModelError,
)
from prompt_hub.visual_routes import create_visual_router
from prompt_hub.web import render_index_html
from prompt_hub.web_capture import WebCaptureService
from prompt_hub.workbench_routes import create_workbench_router
from prompt_hub.workflow_profiles import WorkflowProfileError, WorkflowProfileStore
from prompt_hub.workflow_routes import create_workflow_router
from prompt_hub.workspace_routes import create_workspace_router

MAX_OC_IMPORT_BYTES = 25 * 1024 * 1024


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


class TagLocaleInput(BaseModel):
    tags: list[str] = Field(min_length=1, max_length=500)
    language: Literal["zh", "en"] = "zh"
    allow_model: bool = True


class CaptionLocaleInput(BaseModel):
    caption: str = Field(min_length=1, max_length=12000)


class CaptionReviseInput(BaseModel):
    caption: str = Field(min_length=1, max_length=12000)
    instruction: str = Field(min_length=1, max_length=4000)


def create_app(settings: Settings | None = None) -> FastAPI:
    active_settings = settings or Settings.from_environment()
    model_connections = ModelConnectionStore(active_settings)

    def krea2_captioner(
        image_path: Path,
        model: str,
        existing_caption: str,
        caption_settings: Mapping[str, Any],
    ) -> dict[str, Any]:
        if not MODEL_REF_PATTERN.fullmatch(model):
            return DatasetCurationStore._default_krea2_captioner(  # noqa: SLF001
                image_path,
                model,
                existing_caption,
                caption_settings,
            )
        return draft_krea2_caption(
            image_path=image_path,
            model=model,
            existing_caption=existing_caption,
            mode=caption_settings["mode"],
            trigger=str(caption_settings["trigger"]),
            media_tags=bool(caption_settings["media_tags"]),
            options=dict(caption_settings["options"]),
            max_tokens=int(caption_settings["max_tokens"]),
            connections=model_connections,
        )

    database = PromptDatabase(active_settings.database_path)
    creative_store = CreativeStore(active_settings.database_path)
    scene_store = ScenePlanStore(active_settings.database_path)
    gallery_store = GalleryStore(active_settings)
    job_store = BackgroundJobStore(active_settings.database_path)
    workspace_store = DatasetWorkspaceStore(active_settings)
    curation_store = DatasetCurationStore(
        active_settings,
        workspace_store,
        krea2_captioner=krea2_captioner,
        model_connections=model_connections,
    )
    lora_store = LoraProjectStore(active_settings.lora_projects_root)
    comfy_store = ComfyResultStore(active_settings.comfy_results_root)
    embedding_store = EmbeddingIndexStore(active_settings.embedding_index_root)
    source_sync = SourceSyncService(active_settings, database)
    web_capture = WebCaptureService(active_settings, database)
    remote_store = RemoteNodeStore(active_settings.remote_nodes_root)
    workflow_store = WorkflowProfileStore(active_settings.workflow_profiles_root)
    hybrid_search = HybridSearchService(database, embedding_store, remote_store)
    visual_catalog = VisualAssetCatalog(
        active_settings,
        database,
        workspace_store,
        creative_store,
        comfy_store,
        remote_store,
        web_capture,
        gallery_store,
    )
    visual_config = VisualModelConfigStore(active_settings.library_root / "visual-model.json")
    bundled_model_root = active_settings.models_root / "clip" / "clip-vit-base-patch32"
    try:
        descriptor = visual_config.resolve_descriptor(bundled_model_root)
    except VisualModelError:
        descriptor = bundled_visual_model_descriptor(bundled_model_root)
    visual_encoder = LocalVisualEncoder(descriptor)
    local_visual = LocalVisualIndexService(embedding_store, visual_catalog, visual_encoder)
    tag_locale_cache = TagLocaleCache(active_settings.database_path)
    tag_translator = make_model_translator(model_connections)
    tag_store = TagCompletionStore(
        active_settings.database_path,
        active_settings.tag_completions_root,
        locale_cache=tag_locale_cache,
    )
    optional_models = OptionalModelInstaller(active_settings, job_store)
    backup_manager = BackupManager(active_settings)
    studio_store = StudioStore(active_settings, creative_store, gallery_store)
    studio_service = StudioService(
        studio_store, ImageProviderStore(active_settings.library_root), workflow_store
    )
    studio_captioner = StudioCaptioner(studio_store, model_connections)
    artist_pipeline = ArtistPipeline(
        workspace_store, curation_store, job_store, model_connections, gallery_store
    )
    job_runner = BackgroundJobRunner(
        job_store,
        {
            "artist_pipeline": artist_pipeline.run,
            "dataset_scan": workspace_store.scan_job,
            "comfy_scan": comfy_store.scan_job,
            "gallery_scan": lambda payload, context: gallery_store.scan_root(
                str(payload["root_id"]),
                context=context,
                prune_unmarked=bool(payload.get("prune_unmarked", False)),
            ),
            ARCHIVE_JOB_TYPE: workspace_store.import_archive_job,
            "dataset_wd14": curation_store.tag_job,
            "dataset_krea2_vlm": curation_store.krea2_vlm_job,
            "dataset_krea2_locale": curation_store.krea2_locale_job,
            "source_sync": source_sync.job,
            "local_visual_index": local_visual.job,
            **optional_models.handlers(),
            TAG_DOWNLOAD_JOB_TYPE: tag_store.download_job,
            "personal_backup": backup_job(backup_manager),
            "studio_generate": studio_service.generation_job,
            "studio_caption": studio_captioner.job,
        },
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        active_settings.ensure_directories()
        model_connections.initialize()
        database.initialize()
        creative_store.initialize()
        scene_store.initialize()
        gallery_store.initialize()
        job_store.initialize()
        workspace_store.initialize()
        curation_store.initialize()
        lora_store.initialize()
        comfy_store.initialize()
        embedding_store.initialize()
        remote_store.initialize()
        workflow_store.initialize()
        visual_config.initialize()
        tag_store.initialize()
        studio_store.initialize()
        job_runner.start()
        try:
            yield
        finally:
            job_runner.stop()
            artist_pipeline.browser.close()

    application = FastAPI(
        title="Soda Prompt Hub",
        version=__version__,
        description="Local-first prompt, style, tag, dataset, and workflow hub.",
        lifespan=lifespan,
    )
    application.state.studio = studio_service

    @application.exception_handler(StudioError)
    @application.exception_handler(WorkflowProfileError)
    @application.exception_handler(GalleryError)
    async def studio_error(_request: Request, error: StudioError) -> JSONResponse:
        return JSONResponse(status_code=422, content={"detail": str(error)})

    @application.exception_handler(CreativeProjectConflictError)
    async def studio_conflict(
        _request: Request, error: CreativeProjectConflictError
    ) -> JSONResponse:
        return JSONResponse(status_code=409, content={"detail": str(error)})

    application.include_router(
        create_studio_router(studio_service, job_store, job_runner, model_connections)
    )

    @application.middleware("http")
    async def reject_cross_origin_mutations(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            origin = request.headers.get("origin")
            if request.headers.get("sec-fetch-site") == "cross-site" or (
                origin is not None and not _same_origin(origin, str(request.url))
            ):
                return JSONResponse(status_code=403, content={"detail": "不允许跨站修改本机资料"})
        return await call_next(request)

    application.include_router(
        create_dataset_router(active_settings, creative_store, model_connections)
    )
    application.include_router(artist_pipeline.router(job_runner))
    application.include_router(
        create_workspace_router(
            workspace_store,
            curation_store,
            job_store,
            job_runner,
            remote_store,
        )
    )
    application.include_router(
        create_lora_router(lora_store, workspace_store, curation_store, database)
    )
    application.include_router(
        create_comfy_router(active_settings, comfy_store, creative_store, job_store, job_runner)
    )
    application.include_router(create_embedding_router(embedding_store, workspace_store))
    application.include_router(create_search_router(hybrid_search))
    application.include_router(create_remote_router(remote_store))
    application.include_router(create_model_router(model_connections))
    application.include_router(
        create_gallery_router(
            active_settings, gallery_store, creative_store, job_runner, model_connections
        )
    )
    application.include_router(
        create_scene_router(
            active_settings,
            scene_store,
            creative_store,
            remote_store,
            workflow_store,
            gallery_store,
            model_connections,
        )
    )
    application.include_router(create_optional_model_router(optional_models, job_runner))
    application.include_router(create_source_router(source_sync, job_runner, web_capture))
    application.include_router(
        create_visual_router(
            local_visual,
            embedding_store,
            job_runner,
            job_store,
            visual_config,
            bundled_model_root,
            active_settings,
        )
    )
    application.include_router(
        create_workflow_router(
            active_settings,
            workflow_store,
            creative_store,
            comfy_store,
            remote_store,
        )
    )
    application.include_router(
        create_project_journey_router(
            ProjectJourneyServices(
                settings=active_settings,
                creative_store=creative_store,
                workspace_store=workspace_store,
                curation_store=curation_store,
                job_store=job_store,
                job_runner=job_runner,
                remote_store=remote_store,
            )
        )
    )
    application.include_router(create_tag_completion_router(tag_store, job_runner))
    application.include_router(
        create_local_style_router(LocalStyleLibrary(active_settings.library_root, database))
    )
    application.include_router(
        create_workbench_router(studio_store, workspace_store, gallery_store)
    )
    application.include_router(
        create_agent_router(
            AgentWorkbench(active_settings.library_root, model_connections, studio_store),
            studio_service.providers,
            studio_service,
            job_runner,
        )
    )
    application.include_router(
        create_online_gallery_router(OnlineGallery(active_settings.library_root, gallery_store))
    )
    application.include_router(create_maintenance_router(backup_manager, job_store, job_runner))

    @application.get("/", response_class=HTMLResponse, include_in_schema=False)
    def index() -> str:
        return render_index_html(remote_store.primary_device_label())

    @application.get("/api/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "service": "soda-prompt-hub",
            "version": __version__,
            "release_channel": release_channel(),
            "database": str(active_settings.database_path),
            "process_id": os.getpid(),
        }

    @application.get("/api/system/update-idle")
    def update_idle() -> bool:
        return not any(job_store.list_jobs(status=s, limit=1) for s in ("running", "queued"))

    @application.get("/api/system/version")
    def system_version() -> dict[str, Any]:
        return system_version_info(active_settings)

    @application.get("/api/compute/contract")
    def get_compute_contract() -> dict[str, Any]:
        return compute_contract()

    @application.get("/api/tagger-config")
    def get_tagger_config() -> dict[str, Any]:
        models = [
            {
                "id": config.id,
                "label": config.label,
                "model": config.model_name,
                "general_threshold": config.general_threshold,
                "character_threshold": config.character_threshold,
                "available": all(
                    (active_settings.tagger_model_root(config.id) / filename).is_file()
                    for filename in ("model.onnx", "selected_tags.csv")
                ),
            }
            for config in TAGGER_MODELS.values()
        ]
        return {
            "default_id": DEFAULT_TAGGER_MODEL_ID,
            "id": active_settings.wd14_model_config.id,
            "model": active_settings.wd14_model_name,
            "general_threshold": active_settings.wd14_general_threshold,
            "character_threshold": active_settings.wd14_character_threshold,
            "models": models,
        }

    @application.post("/api/tags/localize")
    def get_localized_tags(payload: TagLocaleInput) -> dict[str, Any]:
        try:
            items = localize_tags(
                payload.tags,
                language=payload.language,
                cache=tag_locale_cache,
                translator=tag_translator if payload.allow_model else None,
            )
        except TagLocaleError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return {"language": payload.language, "items": items}

    @application.post("/api/captions/localize")
    def get_localized_caption(payload: CaptionLocaleInput) -> dict[str, Any]:
        """把一段英文说明翻成中文供人工对照。

        翻不出来时回空字串而不是报错——对照是辅助信息。
        翻译服务出问题不该让逐张审核停下来。
        """
        try:
            text = translate_caption_with_model(
                payload.caption,
                connections=model_connections,
            )
        except TagLocaleError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return {"caption": payload.caption, "localized": text}

    @application.post("/api/captions/revise")
    def revise_caption(payload: CaptionReviseInput) -> dict[str, Any]:
        """按修正意见改写英文草稿。

        与翻译不同。这里失败要报错。使用者按下按钮就是要一个结果。
        静默不做会像按钮坏了。前端也要靠这个错误决定不覆盖既有草稿。
        """
        try:
            revised = revise_caption_with_model(
                payload.caption,
                payload.instruction,
                connections=model_connections,
            )
        except LocalModelError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return {"revised": revised}

    @application.get("/api/tags/catalog")
    def get_tag_catalog(
        language: Literal["zh", "en"] = "zh",
    ) -> dict[str, Any]:
        return {"language": language, "items": tag_catalog(language=language)}

    @application.get("/api/stats")
    def stats() -> dict[str, Any]:
        return database.stats()

    @application.get("/api/sources")
    def sources() -> list[dict[str, Any]]:
        return database.list_sources()

    @application.get("/api/search")
    def search(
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
        _attach_visual_urls(results, safety)
        return {
            "query": query,
            "count": len(results),
            "total": total,
            "offset": offset,
            "results": results,
        }

    @application.put("/api/marks")
    def save_mark(update: MarkUpdate) -> dict[str, Any]:
        return _save_mark(database, update)

    @application.get("/api/nai-recipes/groups")
    def nai_groups(
        source_id: Literal["nai-recipes", "nai-korean", "nai-whiteboard"] = "nai-recipes",
    ) -> list[dict[str, Any]]:
        return database.nai_groups(source_id)

    @application.post("/api/nai-recipes/use")
    def record_nai_use(item: NaiRecipeKey) -> dict[str, bool]:
        try:
            database.save_nai_activity(item.source_id, item.external_id)
        except KeyError as error:
            raise HTTPException(404, "配方不存在") from error
        return {"recorded": True}

    @application.put("/api/nai-recipes/group")
    def save_nai_group(item: NaiRecipeGroup) -> dict[str, str]:
        try:
            database.save_nai_activity(item.source_id, item.external_id, group=item.group)
        except KeyError as error:
            raise HTTPException(404, "配方不存在") from error
        except ValueError as error:
            raise HTTPException(409, str(error)) from error
        return {"nai_group": item.group.strip()}

    @application.get("/api/creative/projects")
    def list_creative_projects(
        limit: Annotated[int, Query(ge=1, le=100)] = 30,
    ) -> list[dict[str, Any]]:
        return creative_store.list_projects(limit=limit)

    @application.post("/api/creative/projects", status_code=201)
    def create_creative_project(payload: CreativeProjectInput) -> dict[str, Any]:
        return creative_store.create_project(payload.model_dump())

    @application.get("/api/creative/projects/{project_id}")
    def get_creative_project(project_id: str) -> dict[str, Any]:
        project = creative_store.get_project(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Creative project not found")
        return project

    @application.get("/api/creative/projects/{project_id}/iteration")
    def get_creative_iteration(project_id: str) -> dict[str, Any]:
        project = creative_store.get_project(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Creative project not found")
        parent_id = str(project.get("lineage", {}).get("parent_project_id", "")).strip()
        parent = creative_store.get_project(parent_id) if parent_id else None
        return iteration_context(project, parent)

    @application.post("/api/creative/projects/{project_id}/iteration/apply")
    def apply_creative_iteration(
        project_id: str, payload: CreativeRevisionInput | None = None
    ) -> dict[str, Any]:
        project = creative_store.get_project(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Creative project not found")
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

    @application.put("/api/creative/projects/{project_id}")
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

    @application.post("/api/creative/compile")
    def compile_creative_prompt(payload: CreativeCompileInput) -> dict[str, Any]:
        values = payload.model_dump(exclude={"profile_id"})
        return compile_prompt(values, payload.profile_id)

    @application.get("/api/creative/projects/{project_id}/export")
    def export_creative_project(project_id: str) -> dict[str, Any]:
        project = creative_store.get_project(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Creative project not found")
        return export_project(project)

    @application.post("/api/creative/projects/{project_id}/results", status_code=201)
    async def upload_creative_result(
        project_id: str,
        request: Request,
        filename: Annotated[str, Query(min_length=1, max_length=180)] = "result.png",
        expected_revision: Annotated[int | None, Query(ge=1)] = None,
    ) -> dict[str, Any]:
        project = creative_store.get_project(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Creative project not found")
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

    @application.post("/api/creative/projects/{project_id}/results/{asset_id}/analyze")
    def analyze_creative_result(
        project_id: str,
        asset_id: str,
        payload: CreativeImageAnalysisInput,
    ) -> dict[str, Any]:
        project = creative_store.get_project(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Creative project not found")
        asset = find_result_asset(project, asset_id)
        if asset is None:
            raise HTTPException(status_code=404, detail="Result image not found")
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

    @application.post("/api/creative/projects/{project_id}/results/{asset_id}/apply")
    def apply_creative_result_review(
        project_id: str,
        asset_id: str,
        payload: CreativeReviewApplyInput,
    ) -> dict[str, Any]:
        project = creative_store.get_project(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Creative project not found")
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

    @application.post(
        "/api/creative/projects/{project_id}/results/{asset_id}/branch",
        status_code=201,
    )
    def branch_creative_result_review(
        project_id: str,
        asset_id: str,
        payload: CreativeReviewBranchInput,
    ) -> dict[str, Any]:
        project = creative_store.get_project(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Creative project not found")
        _check_creative_revision(project, payload.expected_revision)
        asset = find_result_asset(project, asset_id)
        if asset is None:
            raise HTTPException(status_code=404, detail="Result image not found")
        values = next_iteration_values(project, asset, payload.analysis)
        return creative_store.create_project(values)

    @application.get("/api/creative/recipes")
    def list_creative_recipes(
        limit: Annotated[int, Query(ge=1, le=100)] = 30,
    ) -> list[dict[str, Any]]:
        return creative_store.list_recipes(limit=limit)

    @application.post("/api/creative/recipes", status_code=201)
    def save_creative_recipe(payload: RecipeInput) -> dict[str, Any]:
        try:
            return creative_store.save_recipe(
                payload.project_id,
                payload.name,
                favorite=payload.favorite,
            )
        except KeyError as error:
            raise HTTPException(status_code=404, detail="Creative project not found") from error

    @application.get("/api/local-models")
    def local_models() -> dict[str, Any]:
        try:
            return {"available": True, "models": list_local_models()}
        except LocalModelError as error:
            return {"available": False, "models": [], "message": str(error)}

    @application.post("/api/creative/assist")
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

    @application.post("/api/creative/source")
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
        _attach_sourcing_visuals(result, payload.safety_mode)
        return result

    @application.post("/api/creative/source/expand")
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

    @application.post("/api/oc-manager/import")
    async def import_oc_manager_json(
        request: Request,
        filename: Annotated[str, Query(min_length=1, max_length=180)] = "oc-manager-export.json",
    ) -> dict[str, Any]:
        raw = await request.body()
        return _import_oc_manager(active_settings, database, filename, raw)

    @application.get("/api/oc-manager/characters")
    def search_oc_characters(
        query: str = "",
        world: str = "",
        limit: Annotated[int, Query(ge=1, le=50)] = 30,
    ) -> dict[str, Any]:
        results = database.search_oc_characters(query, world=world, limit=limit)
        return {"query": query, "count": len(results), "results": results}

    @application.get("/api/oc-manager/characters/{character_id}")
    def get_oc_character(character_id: str) -> dict[str, Any]:
        result = database.get_oc_character(character_id)
        if result is None:
            raise HTTPException(status_code=404, detail="Character not found")
        return result

    @application.get("/api/oc-manager/characters/{character_id}/creative-seed")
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

    @application.get("/api/oc-manager/worlds")
    def list_oc_worlds() -> list[dict[str, Any]]:
        return database.list_oc_worlds()

    @application.get("/api/oc-manager/lore")
    def search_oc_lore(
        query: str = "",
        world: str = "",
        limit: Annotated[int, Query(ge=1, le=20)] = 10,
    ) -> dict[str, Any]:
        results = database.search_oc_lore(query, world=world, limit=limit)
        return {"query": query, "count": len(results), "results": results}

    @application.get(
        "/media/{source_id}/{variant}/{relative_path:path}",
        response_class=FileResponse,
        include_in_schema=False,
    )
    def media(source_id: str, variant: str, relative_path: str) -> Response:
        return _media_response(active_settings, source_id, variant, relative_path)

    @application.get(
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

    @application.post("/api/import")
    def rebuild_index() -> dict[str, Any]:
        report = import_report(active_settings, database)
        return {"status": "imported", **report, "stats": database.stats()}

    return application


def _same_origin(origin: str, request_url: str) -> bool:
    try:
        source = urlsplit(origin)
        target = urlsplit(request_url)
        if (
            source.scheme not in {"http", "https"}
            or not source.hostname
            or source.username is not None
            or source.password is not None
            or source.path not in {"", "/"}
            or source.query
            or source.fragment
        ):
            return False
        matches = (
            source.scheme,
            source.hostname,
            source.port or (443 if source.scheme == "https" else 80),
        ) == (
            target.scheme,
            target.hostname,
            target.port or (443 if target.scheme == "https" else 80),
        )
    except ValueError:
        return False
    return matches


def _check_creative_revision(project: Mapping[str, Any], expected_revision: int | None) -> None:
    if expected_revision is not None and project["revision"] != expected_revision:
        raise HTTPException(status_code=409, detail="项目已改变, 请重新读取后再确认操作")


def _visual_urls(result: dict[str, Any], safety_filter: str = "") -> list[dict[str, str | bool]]:
    metadata = result.get("metadata", {})
    refs = metadata.get("image_refs", [])
    if not isinstance(refs, list):
        return []
    source_id = str(result.get("source_id", ""))
    visuals: list[dict[str, str | bool]] = []
    for ref in refs[:3]:
        if not isinstance(ref, dict):
            continue
        path = ref.get("path")
        safety = str(ref.get("safety", result.get("safety", "sfw")))
        if not isinstance(path, str) or (safety_filter and safety != safety_filter):
            continue
        encoded_path = quote(path, safe="/")
        original_variant = "thumbnail" if ref.get("original_variant") == "thumbnail" else "original"
        if ref.get("origin") == "gallery" and re.fullmatch(r"gallery-[a-f0-9]{32}", path):
            visuals.append(
                {
                    "thumbnail_url": f"/api/gallery/assets/{path}/media/thumbnail",
                    "original_url": f"/api/gallery/assets/{path}/media/original",
                    "safety": safety,
                }
            )
            continue
        if ref.get("origin") == "local-neons":
            visuals.append(
                {
                    "thumbnail_url": f"/api/local-styles/media/{encoded_path}",
                    "original_url": f"/api/local-styles/media/{encoded_path}",
                    "safety": safety,
                    "preview_only": True,
                }
            )
            continue
        visuals.append(
            {
                "thumbnail_url": f"/media/{source_id}/thumbnail/{encoded_path}",
                "original_url": f"/media/{source_id}/{original_variant}/{encoded_path}",
                "safety": safety,
            }
        )
    return visuals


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


def _attach_visual_urls(results: list[dict[str, Any]], safety_filter: str = "") -> None:
    for result in results:
        result["visuals"] = _visual_urls(result, safety_filter)


def _attach_sourcing_visuals(result: dict[str, Any], safety_mode: str) -> None:
    allowed = allowed_safety_levels(safety_mode)
    groups = result.get("slots", {})
    if not isinstance(groups, dict):
        return
    for group in groups.values():
        if not isinstance(group, dict):
            continue
        candidates = group.get("candidates", [])
        if not isinstance(candidates, list):
            continue
        for candidate in candidates:
            if isinstance(candidate, dict):
                candidate["visuals"] = [
                    visual for visual in _visual_urls(candidate) if visual["safety"] in allowed
                ]


app = create_app()
