"""Public Pixiv illustrations and explicit X media selections, without session secrets."""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any

from pydantic import BaseModel, ConfigDict, Field

from prompt_hub.online_gallery import fetch_json
from prompt_hub.studio_store import StudioError

if TYPE_CHECKING:
    from collections.abc import Callable

Data = dict[str, Any]
WEB_LIMIT = 12


class MediaRef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    handle: str = Field(pattern=r"^[A-Za-z0-9_]{1,15}$")
    post: str = Field(pattern=r"^[0-9]{1,22}$")
    photo: int = Field(ge=1, le=4)
    media: str = Field(pattern=r"^[A-Za-z0-9_-]{5,64}$")
    fmt: str = Field(pattern=r"^(jpg|png|webp)$")


def x_media(handle: str, refs: list[MediaRef], limit: int) -> list[Data]:
    rows: dict[str, Data] = {}
    for ref in refs:
        if ref.handle.lower() != handle.removeprefix("@").lower():
            msg = "网页作品与 X 账号不符"
            raise ValueError(msg)
        key = f"{ref.post}_{ref.photo}"
        rows[key] = {
            "source": "twitter",
            "id": key,
            "source_url": f"https://x.com/{ref.handle}/status/{ref.post}/photo/{ref.photo}",
            "image_url": f"https://pbs.twimg.com/media/{ref.media}?format={ref.fmt}&name=orig",
            "width": None,
            "height": None,
            "md5": None,
            "rating": "网页选图 · 分级未核验",
            "via": "browser",
        }
    if not rows:
        msg = "请从 X 媒体页复制作品"
        raise ValueError(msg)
    return list(rows.values())[:limit]


def pixiv_public(uid: str, limit: int, fetch: Callable[[str], Data] | None = None) -> list[Data]:
    if not re.fullmatch(r"[0-9]{1,16}", uid):
        msg = "请填写 Pixiv 数字账号"
        raise ValueError(msg)
    fetch = fetch or fetch_json
    profile = fetch(f"https://www.pixiv.net/ajax/user/{uid}/profile/all")
    body = profile.get("body") if isinstance(profile, dict) else None
    works = body.get("illusts") if isinstance(body, dict) else None
    if not isinstance(works, dict):
        msg = "无法读取 Pixiv 公开插画列表"
        raise StudioError(msg)
    rows = []
    for key in list(works)[:WEB_LIMIT]:
        if not re.fullmatch(r"[0-9]{1,16}", key):
            continue
        try:
            data = fetch(f"https://www.pixiv.net/ajax/illust/{key}")
        except (StudioError, ValueError):
            continue
        b = data.get("body") if isinstance(data, dict) else None
        if not isinstance(b, dict) or b.get("userId") != uid or b.get("xRestrict") != 0:
            continue
        url = (b.get("urls") or {}).get("original") or ""
        if not re.fullmatch(
            rf"https://i\.pximg\.net/img-original/img/[0-9/]+/{key}_p0\.(?:png|jpg|webp)", url
        ):
            continue
        rows.append(
            {
                "source": "pixiv",
                "id": key,
                "source_url": f"https://www.pixiv.net/artworks/{key}",
                "image_url": url,
                "width": b.get("width"),
                "height": b.get("height"),
                "title": b.get("title"),
                "md5": None,
                "rating": "Pixiv 全年龄 · 首图",
                "via": "public",
            }
        )
        if len(rows) >= limit:
            break
    return rows
