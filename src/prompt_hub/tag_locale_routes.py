"""Tagger configuration, tag localization and caption revision endpoints."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from prompt_hub.config import DEFAULT_TAGGER_MODEL_ID, TAGGER_MODELS, Settings
from prompt_hub.local_model import (
    LocalModelError,
    revise_caption_with_model,
)
from prompt_hub.tag_locale import (
    TagLocaleCache,
    TagLocaleError,
    localize_tags,
    tag_catalog,
    translate_caption_with_model,
)

if TYPE_CHECKING:
    from collections.abc import Callable

    from prompt_hub.model_connections import ModelConnectionStore


class TagLocaleInput(BaseModel):
    tags: list[str] = Field(min_length=1, max_length=500)
    language: Literal["zh", "en"] = "zh"
    allow_model: bool = True


class CaptionLocaleInput(BaseModel):
    caption: str = Field(min_length=1, max_length=12000)


class CaptionReviseInput(BaseModel):
    caption: str = Field(min_length=1, max_length=12000)
    instruction: str = Field(min_length=1, max_length=4000)


def create_tag_locale_router(
    active_settings: Settings,
    model_connections: ModelConnectionStore,
    tag_locale_cache: TagLocaleCache,
    tag_translator: Callable[[str], str],
) -> APIRouter:
    router = APIRouter()

    @router.get("/api/tagger-config")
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

    @router.post("/api/tags/localize")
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

    @router.post("/api/captions/localize")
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

    @router.post("/api/captions/revise")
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

    @router.get("/api/tags/catalog")
    def get_tag_catalog(
        language: Literal["zh", "en"] = "zh",
    ) -> dict[str, Any]:
        return {"language": language, "items": tag_catalog(language=language)}

    return router
