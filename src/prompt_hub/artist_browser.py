"""Official site windows. Browser-owned sessions never enter the Hub job payload."""

from __future__ import annotations

import os
import re
from concurrent.futures import ThreadPoolExecutor
from typing import TYPE_CHECKING, Any, Literal
from urllib.parse import urlsplit

from playwright.sync_api import Browser, BrowserContext, Error, Page, Playwright, sync_playwright

from prompt_hub.artist_credentials import SiteVault
from prompt_hub.artist_web import WEB_LIMIT, MediaRef, pixiv_public, x_media
from prompt_hub.studio_store import StudioError

if TYPE_CHECKING:
    from pathlib import Path

Site = Literal["pixiv", "twitter"]
Data = dict[str, Any]
LOGIN = {
    "pixiv": "https://accounts.pixiv.net/login?return_to=https%3A%2F%2Fwww.pixiv.net%2F",
    "twitter": "https://x.com/i/flow/login",
}
HOME: dict[Site, str] = {"pixiv": "https://www.pixiv.net/", "twitter": "https://x.com/home"}
X_IMAGES = r"""handle => Array.from(document.querySelectorAll('a[href*="/photo/"]')).flatMap(a=>{
 const m=a.pathname.match(/^\/(\w+)\/status\/(\d+)\/photo\/([1-4])$/);
 const img=a.querySelector("img");
 if(!m||m[1].toLowerCase()!==handle.toLowerCase()||!img||!img.getClientRects().length)return [];
 const url=new URL(img.currentSrc||img.src,location.href);
 const id=url.pathname.match(/^\/media\/([A-Za-z0-9_-]{5,64})(?:\.\w+)?$/);
 const fmt=url.searchParams.get("format")||"jpg";
 if(!id||url.hostname!=="pbs.twimg.com"||!["png","jpg","webp"].includes(fmt))return [];
 return [{handle:m[1],post:m[2],photo:Number(m[3]),media:id[1],fmt}];
})"""
PIXIV_USER = """() => {
 try {
   const meta=document.querySelector('meta[name="global-data"],meta#meta-global-data');
   return Number(JSON.parse(meta?.content||'{}').userData?.id)>0
 }
 catch{return false}
}"""


def _signed_in(page: Page, site: Site) -> bool:
    parsed = urlsplit(page.url)
    if parsed.scheme != "https":
        return False
    host = parsed.hostname
    if site == "pixiv":
        return host == "www.pixiv.net" and (
            bool(page.evaluate(PIXIV_USER))
            or page.locator(
                'header a[href="/settings/profile"],header a[href="/manage/illusts"]'
            ).first.is_visible()
        )
    return (
        host == "x.com"
        and page.locator(
            '[data-testid="AppTabBar_Profile_Link"],[data-testid="SideNav_AccountSwitcher_Button"]'
        ).first.is_visible()
    )


def _limited(page: Page) -> bool:
    url = urlsplit(page.url)
    if url.scheme != "https" or url.hostname != "x.com" or "login" not in url.path:
        return False
    return page.get_by_text(
        re.compile(
            r"临时限制.{0,8}登录|暫時限制.{0,8}登入|temporarily limited.{0,15}(?:sign|log)[ -]?in",
            re.IGNORECASE,
        )
    ).first.is_visible()


def _pixiv_fetch(context: BrowserContext, url: str) -> Data:
    if not url.startswith("https://www.pixiv.net/ajax/"):
        raise ValueError
    response = context.request.get(
        url, headers={"Referer": "https://www.pixiv.net/"}, timeout=12000, max_redirects=0
    )
    try:
        if not response.ok:
            msg = "Pixiv 无法读取作品，请检查登录或网络"
            raise StudioError(msg)
        return response.json()
    finally:
        response.dispose()


def _x_rows(context: BrowserContext, target: str, limit: int) -> list[Data]:
    handle = target.removeprefix("@")
    if not re.fullmatch(r"[a-zA-Z0-9_]{1,15}", handle):
        msg = "请填写 X 账号"
        raise ValueError(msg)
    page = context.new_page()
    try:
        page.goto(f"https://x.com/{handle}/media", wait_until="domcontentloaded", timeout=30000)
        if urlsplit(page.url).hostname != "x.com":
            raise ValueError
        page.locator(
            'a[href*="/photo/"] img, input[autocomplete="username"], [data-testid="emptyState"]'
        ).first.wait_for(timeout=18000)
        refs: dict[tuple[str, int], MediaRef] = {}
        for _ in range(8):
            previous = len(refs)
            for item in page.evaluate(X_IMAGES, handle):
                ref = MediaRef.model_validate(item)
                refs[ref.post, ref.photo] = ref
            if len(refs) >= limit or previous == len(refs):
                break
            page.mouse.wheel(0, 850)
            page.wait_for_timeout(850)
        if not refs:
            msg = "X 未返回公开图片，请检查登录状态和账号"
            raise ValueError(msg)
        return x_media(handle, list(refs.values()), limit)
    finally:
        if not page.is_closed():
            page.close()


def _restore(context: BrowserContext, site: Site) -> None:
    """Recheck the official home page without submitting or replaying a login."""
    page = context.pages[0] if context.pages else context.new_page()
    try:
        page.goto(HOME[site], wait_until="domcontentloaded", timeout=25000)
        for _ in range(12):
            if _signed_in(page, site) or "login" in urlsplit(page.url).path:
                break
            page.wait_for_timeout(500)
    except Error:
        # A failed home page should not prevent an independent media request.
        return


class ArtistBrowser:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.vault = SiteVault(root.parent / "site-credentials")
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="artist-sites")
        self.driver: Playwright | None = None
        self.sessions: dict[Site, BrowserContext] = {}

    def _active(self, site: Site) -> BrowserContext | None:
        existing = self.sessions.get(site)
        if existing:
            for tab in existing.pages:
                try:
                    tab.wait_for_timeout(10)
                    if not tab.is_closed():
                        return existing
                except Error:
                    continue
            self.sessions.pop(site, None)
        return None

    def _open(self, site: Site) -> BrowserContext:
        existing = self._active(site)
        if existing:
            return existing
        if not self.driver:
            self.driver = sync_playwright().start()
        directory = self.root / site
        returning = (directory / "Default").is_dir()
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        path = os.getenv("HUB_LOGIN_BROWSER")
        for channel in [None] if path else ["chrome", "msedge", "chromium"]:
            try:
                context = self.driver.chromium.launch_persistent_context(
                    directory,
                    executable_path=path,
                    channel=channel,
                    headless=False,
                    no_viewport=True,
                    chromium_sandbox=True,
                    accept_downloads=False,
                    timeout=20000,
                    args=["--disable-session-crashed-bubble"],
                )
            except Error:
                continue
            self.sessions[site] = context

            def closed(current: BrowserContext) -> None:
                if self.sessions.get(site) is current:
                    self.sessions.pop(site, None)

            context.on("close", closed)
            if returning:
                _restore(context, site)
            return context
        msg = "无法打开登录窗口，请检查 Chrome 或 Edge，或关闭被占用的 Hub 站点窗口"
        raise ValueError(msg)

    @staticmethod
    def _inspect(context: BrowserContext, site: Site, *, login: bool) -> str | None:
        limited = False
        for tab in context.pages:
            if tab.is_closed():
                continue
            try:
                # Dispatch navigation and close events before reading the cached URL.
                tab.wait_for_timeout(10)
                if _signed_in(tab, site):
                    if login:
                        tab.bring_to_front()
                    return "connected"
                if site == "twitter" and _limited(tab):
                    limited = True
            except Error:
                continue
        if limited:
            return "limited"
        return None

    def _state(self, site: Site, *, login: bool) -> str:
        context = self._open(site) if login else self.sessions.get(site)
        if not context:
            return "closed"
        state = self._inspect(context, site, login=login)
        if state:
            return state
        if site not in self.sessions:
            return "closed"
        if login:
            page = context.pages[0] if context.pages else context.new_page()
            page.bring_to_front()
            if (
                "login" not in urlsplit(page.url).path
                or urlsplit(page.url).hostname != urlsplit(LOGIN[site]).hostname
            ):
                page.goto(LOGIN[site], wait_until="commit", timeout=25000)
        return "waiting"

    def state(self, site: Site, *, login: bool = False) -> str:
        try:
            return self.pool.submit(self._state, site, login=login).result(timeout=65)
        except (Error, TimeoutError, OSError):
            return "unavailable"

    def _ephemeral_browser(self) -> Browser:
        # A disposable context prevents Chromium from persisting a second copy.
        if not self.driver:
            self.driver = sync_playwright().start()
        path = os.getenv("HUB_LOGIN_BROWSER")
        browser = None
        for channel in [None] if path else ["chrome", "msedge", "chromium"]:
            try:
                browser = self.driver.chromium.launch(
                    channel=channel,
                    executable_path=path,
                    chromium_sandbox=True,
                    headless=True,
                    timeout=20000,
                )
                break
            except Error:
                continue
        if not browser:
            msg = "请在 Hub 中检查 Chrome 或 Edge 是否可用"
            raise StudioError(msg)
        return browser

    def _with_credentials(self, site: Site, target: str, limit: int) -> list[Data]:
        browser = self._ephemeral_browser()
        try:
            context = browser.new_context(accept_downloads=False, service_workers="block")
            origin = "https://www.pixiv.net/" if site == "pixiv" else "https://x.com/"
            for key, value in self.vault.read(site).items():
                context.add_cookies(
                    [
                        {
                            "url": origin,
                            "name": key,
                            "value": value,
                            "secure": True,
                            "httpOnly": key != "ct0",
                        }
                    ]
                )
            page = context.new_page()
            page.goto(HOME[site], wait_until="domcontentloaded", timeout=30000)
            for _ in range(16):
                if _signed_in(page, site):
                    break
                if "login" in urlsplit(page.url).path:
                    break
                page.wait_for_timeout(500)
            if not _signed_in(page, site):
                msg = "请在 Hub 站点账号中重新验证，当前凭证未确认登录"
                raise StudioError(msg)
            if not target:
                return []
            if site == "twitter":
                return _x_rows(context, target, limit)
            return pixiv_public(
                target, min(WEB_LIMIT, limit), lambda url: _pixiv_fetch(context, url)
            )
        finally:
            browser.close()

    def _secure_read(self, site: Site, target: str, limit: int) -> list[Data]:
        try:
            return self._with_credentials(site, target, limit)
        except StudioError:
            raise
        except Exception:  # noqa: BLE001 - do not expose browser exception payloads
            msg = "请在 Hub 站点账号中检查凭证、浏览器或网络"
            raise StudioError(msg) from None

    def verify(self, site: Site) -> str:
        try:
            self.pool.submit(self._secure_read, site, "", 0).result(timeout=110)
        except (StudioError, TimeoutError):
            return "unverified"
        return "connected"

    def _read(self, site: Site, target: str, limit: int) -> list[Data]:
        if self.vault.configured(site):
            return self._secure_read(site, target, limit)
        if site == "twitter":
            context = self._open(site)
            if self._state(site, login=False) == "limited":
                msg = "请在 Hub 中暂停 X 探测，当前窗口登录被临时限制"
                raise StudioError(msg)
            try:
                return _x_rows(context, target, limit)
            except (Error, ValueError) as exc:
                if self._state(site, login=False) != "connected":
                    msg = "请在 Hub 的 X 官方窗口登录后重新浏览"
                    raise StudioError(msg) from exc
                raise
        # A previous browser launch alone does not establish a signed-in session.
        context = self._active(site)
        if context and self._state(site, login=False) == "connected":
            return pixiv_public(
                target, min(limit, WEB_LIMIT), lambda url: _pixiv_fetch(context, url)
            )
        return pixiv_public(target, min(limit, WEB_LIMIT))

    def read(self, site: Site, target: str, limit: int) -> list[Data]:
        try:
            return self.pool.submit(self._read, site, target, limit).result(timeout=180)
        except StudioError as exc:
            if str(exc).startswith("请在 Hub"):
                raise ValueError(str(exc)) from exc
            msg = "Pixiv 暂时无法读取作品，请检查网络"
            raise ValueError(msg) from exc
        except (Error, TimeoutError, OSError, ValueError) as exc:
            msg = "请检查站点登录、画师账号或网络，再重新探测"
            raise ValueError(msg) from exc

    def _close(self) -> None:
        for context in list(self.sessions.values()):
            try:
                context.close()
            except Error:
                continue
        if self.driver:
            self.driver.stop()

    def close(self) -> None:
        self.pool.submit(self._close).result()
        self.pool.shutdown()
