from pathlib import Path

import pytest

from prompt_hub.web_resources import read_web_asset


@pytest.fixture
def columns():
    """Use a real origin for storage, without starting a server or opening a user library."""
    playwright = pytest.importorskip("playwright.sync_api")
    html = """
        <div class="shell">
          <nav class="app-nav">Hub</nav>
          <main style="display:grid;height:400px;grid-template-columns:
          var(--soda-left) var(--soda-gap-left) auto var(--soda-gap-right) var(--soda-right)">
          </main>
        </div>
    """
    with playwright.sync_playwright() as runtime:
        if Path(runtime.chromium.executable_path).is_file():
            browser = runtime.chromium.launch()
        else:
            try:
                browser = runtime.chromium.launch(channel="msedge")
            except playwright.Error as exc:
                pytest.skip(f"No local Chromium or Edge available: {exc}")
        page = browser.new_page(viewport={"width": 1400, "height": 800}, reduced_motion="reduce")
        page.set_default_timeout(3000)
        page.route("**/*", lambda route: route.fulfill(content_type="text/html", body=html))
        page.add_init_script(
            """window.addEventListener("DOMContentLoaded", () => {
            const style=document.createElement("style");
            style.textContent=`"""
            + read_web_asset("columns.css")
            + """`;
            document.head.append(style);
            """
            + read_web_asset("columns.js")
            + """
            window.mount = key => window.SodaColumns.mount({
                root:document.querySelector("main"), key, widths:[220,300],
                min:[170,230], centerMin:580, collapse:"left"
            });
            window.mount("a");
            });"""
        )
        page.goto("http://localhost/")
        page.locator("#sodaLayoutBar").wait_for()
        yield page
        browser.close()


def test_page_preferences_isolate_drag_fold_and_focus(columns):
    page = columns
    bar = page.locator("#sodaLayoutBar")
    left = page.locator(".soda-splitter[data-side=left]")
    right = page.locator(".soda-splitter[data-side=right]")
    box = left.bounding_box()
    page.mouse.move(box["x"] + 6, box["y"] + 40)
    page.mouse.down()
    page.mouse.move(box["x"] + 56, box["y"] + 40)
    page.mouse.up()
    assert left.get_attribute("aria-valuenow") == "270"
    right.press("ArrowLeft")
    assert right.get_attribute("aria-valuenow") == "308"
    bar.locator("[data-layout-action=right]").click()
    assert right.is_hidden()
    page.evaluate("void mount('b')")
    assert left.get_attribute("aria-valuenow") == "220"
    assert right.is_visible()
    page.reload()
    assert left.get_attribute("aria-valuenow") == "270"
    assert right.is_hidden()
    bar.locator("[data-layout-action=focus]").click()
    assert left.is_hidden()
    page.keyboard.press("Escape")
    assert left.is_visible()
    assert right.is_hidden()
    bar.locator("[data-layout-action=right]").click()
    assert right.get_attribute("aria-valuenow") == "308"
    bar.locator("[data-layout-action=reset]").click()
    assert right.get_attribute("aria-valuenow") == "300"
    assert left.get_attribute("aria-valuenow") == "220"


def test_auto_fold_is_temporary_and_drag_to_edge_is_saved(columns):
    page = columns
    left = page.locator(".soda-splitter[data-side=left]")
    page.set_viewport_size({"width": 950, "height": 800})
    left.wait_for(state="hidden")
    page.set_viewport_size({"width": 1400, "height": 800})
    left.wait_for()
    box = left.bounding_box()
    page.mouse.move(box["x"] + 6, box["y"] + 40)
    page.mouse.down()
    page.mouse.move(30, box["y"] + 40)
    page.mouse.up()
    page.reload()
    assert left.is_hidden()
    page.locator("[data-layout-action=left]").click()
    assert left.get_attribute("aria-valuenow") == "220"
