"""Compose the API, shared stores, background jobs and application lifecycle."""

from __future__ import annotations

import os
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response

from prompt_hub import __version__
from prompt_hub.agent_workbench import AgentWorkbench, create_agent_router
from prompt_hub.artist_pipeline import ArtistPipeline
from prompt_hub.background_jobs import BackgroundJobRunner, BackgroundJobStore
from prompt_hub.comfy_results import ComfyResultStore
from prompt_hub.comfy_routes import create_comfy_router
from prompt_hub.compute_bridge import compute_contract
from prompt_hub.config import Settings
from prompt_hub.creative import (
    CreativeProjectConflictError,
    CreativeStore,
)
from prompt_hub.creative_routes import create_creative_router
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
from prompt_hub.library_routes import create_library_router
from prompt_hub.local_model import (
    draft_krea2_caption,
)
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
from prompt_hub.media_routes import create_media_router
from prompt_hub.model_connections import MODEL_REF_PATTERN, ModelConnectionStore
from prompt_hub.model_routes import create_model_router
from prompt_hub.oc_routes import create_oc_router
from prompt_hub.online_gallery import OnlineGallery, create_online_gallery_router
from prompt_hub.optional_model_routes import create_optional_model_router
from prompt_hub.optional_models import OptionalModelInstaller
from prompt_hub.project_journey import ProjectJourneyServices, create_project_journey_router
from prompt_hub.release_info import release_channel, system_version_info
from prompt_hub.remote_nodes import RemoteNodeStore
from prompt_hub.remote_routes import create_remote_router
from prompt_hub.scene_planning import ScenePlanStore
from prompt_hub.scene_routes import create_scene_router
from prompt_hub.search_routes import create_search_router
from prompt_hub.source_routes import create_source_router
from prompt_hub.source_sync import SourceSyncService
from prompt_hub.studio_captions import StudioCaptioner
from prompt_hub.studio_providers import ImageProviderStore
from prompt_hub.studio_routes import create_studio_router
from prompt_hub.studio_service import StudioService
from prompt_hub.studio_store import StudioError, StudioStore
from prompt_hub.tag_completion_routes import create_tag_completion_router
from prompt_hub.tag_completions import TAG_DOWNLOAD_JOB_TYPE, TagCompletionStore
from prompt_hub.tag_locale import (
    TagLocaleCache,
    make_model_translator,
)
from prompt_hub.tag_locale_routes import create_tag_locale_router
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

    application.include_router(
        create_tag_locale_router(
            active_settings, model_connections, tag_locale_cache, tag_translator
        )
    )
    application.include_router(create_library_router(database))
    application.include_router(
        create_creative_router(creative_store, database, active_settings, model_connections)
    )
    application.include_router(create_oc_router(active_settings, database))
    application.include_router(create_media_router(active_settings, creative_store))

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


app = create_app()
