"""Windows current-user encryption. Never put station credentials in a job or response."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from typing import TYPE_CHECKING, Literal

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse
from starlette.concurrency import run_in_threadpool

if TYPE_CHECKING:
    from collections.abc import Callable

if sys.platform == "win32":
    import win32crypt  # ty: ignore[unresolved-import] - Windows extension loaded by pywin32.pth

Site = Literal["pixiv", "twitter"]
FIELDS = {"pixiv": ("PHPSESSID",), "twitter": ("auth_token", "ct0")}
MAX_BYTES = 12000
MAX_FIELD = 4096
NO_STORE = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
}


def local_only(request: Request) -> None:
    local = {"localhost", "127.0.0.1", "::1"}
    origin = request.headers.get("origin")
    if (
        not request.client
        or request.client.host not in local
        or request.url.hostname not in local
        or (origin and origin != f"{request.url.scheme}://{request.url.netloc}")
    ):
        raise HTTPException(403, "站点配置仅供本机访问")


def validate(site: str, data: object) -> dict[str, str]:
    if not isinstance(data, dict) or set(data) != set(FIELDS[site]):
        raise ValueError
    result = {}
    for key in FIELDS[site]:
        value = data[key]
        if (
            not isinstance(value, str)
            or len(value) > MAX_FIELD
            or not re.fullmatch(r"[A-Za-z0-9_~+.%-]+", value.strip())
        ):
            raise ValueError
        result[key] = value.strip()
    return result


class SiteVault:
    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.lock = Lock()

    def path(self, site: str) -> Path:
        if site not in FIELDS:
            raise ValueError
        return self.folder / (site + ".dpapi")

    def configured(self, site: str) -> bool:
        return self.path(site).is_file()

    def save(self, site: str, values: object) -> None:
        data = validate(site, values)
        if sys.platform != "win32":
            raise OSError
        encrypted = win32crypt.CryptProtectData(
            json.dumps(data).encode(), "Soda Prompt Hub", site.encode(), None, None, 1
        )
        with self.lock:
            self.folder.mkdir(parents=True, exist_ok=True)
            with NamedTemporaryFile(dir=self.folder, delete=False) as f:
                tmp = Path(f.name)
                f.write(encrypted)
            try:
                tmp.replace(self.path(site))
            finally:
                tmp.unlink(missing_ok=True)

    def read(self, site: str) -> dict[str, str]:
        if sys.platform != "win32":
            raise OSError
        with self.lock:
            encrypted = self.path(site).read_bytes()
        raw = win32crypt.CryptUnprotectData(encrypted, site.encode(), None, None, 1)[1]
        return validate(site, json.loads(raw))

    def clear(self, site: str) -> None:
        with self.lock:
            self.path(site).unlink(missing_ok=True)


async def _perform(
    request: Request, site: Site, action: str, vault: SiteVault, verify: Callable[[Site], str]
) -> str:
    if action == "save":
        raw = await request.body()
        if len(raw) > MAX_BYTES:
            raise ValueError
        vault.save(site, json.loads(raw))
        return "saved"
    if action == "clear":
        vault.clear(site)
        return "cleared"
    if not vault.configured(site):
        raise ValueError
    return await run_in_threadpool(verify, site)


def account_routes(router: APIRouter, vault: SiteVault, verify: Callable[[Site], str]) -> None:
    @router.get("/accounts", response_class=HTMLResponse)
    def accounts(request: Request) -> HTMLResponse:
        local_only(request)
        html = (
            Path(__file__)
            .with_name("web_assets")
            .joinpath("site_accounts.html")
            .read_text(encoding="utf-8-sig")
        )
        return HTMLResponse(
            html,
            headers={
                **NO_STORE,
                "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; "
                "script-src 'unsafe-inline'; "
                "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            },
        )

    @router.get("/accounts/{site}")
    def status(site: str, request: Request) -> JSONResponse:
        local_only(request)
        if site not in FIELDS:
            raise HTTPException(404)
        return JSONResponse(
            {"configured": vault.configured(site), "supported": sys.platform == "win32"},
            headers=NO_STORE,
        )

    @router.post("/accounts/{site}/{action}")
    async def configure(site: Site, action: str, request: Request) -> JSONResponse:
        local_only(request)
        if site not in FIELDS or action not in {"save", "clear", "verify"}:
            raise HTTPException(404)
        if (
            request.headers.get("x-hub-site") != "local"
            or request.headers.get("content-type") != "application/json"
        ):
            raise HTTPException(403)
        if sys.platform != "win32":
            raise HTTPException(503, "此版本仅支持 Windows 加密存储")
        try:
            state = await _perform(request, site, action, vault, verify)
        except ValueError:
            raise HTTPException(400, "请检查字段，只填写各项的值") from None
        except Exception:  # noqa: BLE001 - never echo native errors or request values
            raise HTTPException(
                503, "本机加密存储或验证失败，请检查当前 Windows 用户与网络"
            ) from None
        return JSONResponse(
            {"state": state, "configured": vault.configured(site)}, headers=NO_STORE
        )
