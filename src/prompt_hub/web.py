import html
import json
import re

from prompt_hub import __version__
from prompt_hub.comfy_web import COMFY_HTML, COMFY_SCRIPT, COMFY_STYLES
from prompt_hub.creative_web import CREATIVE_HTML, CREATIVE_SCRIPT, CREATIVE_STYLES
from prompt_hub.gallery_web import GALLERY_HTML, GALLERY_SCRIPT, GALLERY_STYLES
from prompt_hub.lora_web import LORA_HTML, LORA_SCRIPT, LORA_STYLES
from prompt_hub.optional_models_web import (
    OPTIONAL_MODELS_HTML,
    OPTIONAL_MODELS_SCRIPT,
    OPTIONAL_MODELS_STYLES,
)
from prompt_hub.remote_web import REMOTE_HTML, REMOTE_SCRIPT, REMOTE_STYLES
from prompt_hub.search_web import SEARCH_HTML, SEARCH_SCRIPT, SEARCH_STYLES
from prompt_hub.source_center_web import (
    SOURCE_CENTER_HTML,
    SOURCE_CENTER_SCRIPT,
    SOURCE_CENTER_STYLES,
)
from prompt_hub.usage_modes import LINUX_LOCAL, USAGE_MODES, platform_usage_mode
from prompt_hub.web_resources import read_web_asset
from prompt_hub.workspace_web import WORKSPACE_HTML, WORKSPACE_SCRIPT, WORKSPACE_STYLES

_COLUMN_MODULES = ("columns_creation", "columns_library", "columns_workflow", "columns_pages")


def _styles(*names: str) -> str:
    return "".join(f"<style>{read_web_asset(name + '.css')}</style>" for name in names)


def _scripts(*names: str) -> str:
    return "".join(f"<script>{read_web_asset(name + '.js')}</script>" for name in names)


def _page_styles() -> str:
    # Later styles override earlier components. Keep the cascade in one place.
    return "".join(
        (
            CREATIVE_STYLES,
            GALLERY_STYLES,
            WORKSPACE_STYLES,
            LORA_STYLES,
            COMFY_STYLES,
            SEARCH_STYLES,
            REMOTE_STYLES,
            SOURCE_CENTER_STYLES,
            _styles("studio", "theme", "library", "workbench", "workbench_extra"),
            f"<style>{read_web_asset('creation_canvas.css')}{read_web_asset('draw_panel.css')}</style>",
            _styles(
                "prompt_editor",
                "online_gallery_viewer",
                "approved_layout",
                "hub_shell",
                "character_browser",
                "dataset_layout",
                "nai_browser",
                "nai_compare",
                "nai_history",
                "prompt_review",
                "first_run",
                "novelai_characters",
                "novelai_account",
            ),
            f'<style id="sodaColumnsStyle">{read_web_asset("columns.css")}</style>',
            _styles(*_COLUMN_MODULES),
            f'<style id="sodaAtelierStyle">{read_web_asset("soda_atelier.css")}</style>',
            f'<style id="sodaMotionStyle">{read_web_asset("soda_motion.css")}</style>',
        )
    )


def _page_modules() -> str:
    # Controls must exist before their scripts run. Columns then move the mounted controls.
    return "".join(
        (
            OPTIONAL_MODELS_STYLES,
            OPTIONAL_MODELS_HTML,
            CREATIVE_SCRIPT,
            GALLERY_SCRIPT,
            SEARCH_SCRIPT,
            WORKSPACE_SCRIPT,
            LORA_SCRIPT,
            COMFY_SCRIPT,
            REMOTE_SCRIPT,
            SOURCE_CENTER_SCRIPT,
            OPTIONAL_MODELS_SCRIPT,
            _scripts("studio", "nai_compare", "nai_history", "nai_browser", "library"),
            read_web_asset("workbench.html"),
            _scripts(
                "workbench",
                "gallery_workbench",
                "online_gallery",
                "artist_gallery",
                "artist_pipeline",
                "prompt_review",
                "agent_clients",
                "agent",
                "novelai",
                "local_styles_settings",
                "prompt_editor",
            ),
            read_web_asset("creation_canvas.html"),
            _scripts(
                "novelai_presets",
                "creation_canvas",
                "draw_panel",
                "online_gallery_viewer",
                "first_run",
                "approved_layout",
                "character_browser",
                "novelai_characters",
            ),
            read_web_asset("novelai_account.html"),
            _scripts("novelai_account", "columns", *_COLUMN_MODULES),
            f'<script data-version="{html.escape(__version__)}">'
            + read_web_asset("activity_dock.js")
            + "</script>",
        )
    )


def _assemble_index() -> str:
    parts = {
        "THEME": _scripts("theme"),
        "BASE_STYLES": read_web_asset("base.css"),
        "PAGE_STYLES": _page_styles(),
        "NAVIGATION": read_web_asset("studio_nav.html"),
        "LANDSCAPE": read_web_asset("home_landscape.html"),
        "STUDIO_PAGES": read_web_asset("studio_home.html") + "\n" + read_web_asset("studio.html"),
        "PAGES": f"{CREATIVE_HTML}{GALLERY_HTML}{SEARCH_HTML}{WORKSPACE_HTML}{LORA_HTML}{COMFY_HTML}{REMOTE_HTML}",
        "SOURCE_CENTER": SOURCE_CENTER_HTML,
        "I18N_SCRIPT": "\n".join(
            read_web_asset(name) for name in ("workbench_i18n.js", "studio_i18n.js", "i18n.js")
        ),
        "BASE_SCRIPT": read_web_asset("navigation.js") + "\n" + read_web_asset("base.js"),
        "PAGE_MODULES": _page_modules(),
    }
    # Runtime placeholders for device name, mode and example paths survive this pass.
    slots = r"__PROMPT_HUB_(" + "|".join(parts) + r")__"
    page = re.sub(slots, lambda match: parts[match[1]], read_web_asset("index.html"))
    # Legacy action buttons and template strings also receive explicit semantics.
    return re.sub(r"<button\b(?![^>]*\btype\s*=)", '<button type="button"', page)


INDEX_HTML = _assemble_index()


def render_index_html(device_name: str, *, usage_mode: str | None = None) -> str:
    mode = usage_mode or platform_usage_mode()
    if mode not in USAGE_MODES:
        message = f"Unsupported usage mode: {mode}"
        raise ValueError(message)
    dataset_example, model_example = _usage_mode_examples(mode)
    safe_name = device_name.strip() or (
        "Linux 绘图设备" if mode == LINUX_LOCAL else "Windows 绘图设备"
    )
    script_name = (
        json.dumps(safe_name, ensure_ascii=False)
        .replace("<", r"\u003c")
        .replace(">", r"\u003e")
        .replace("&", r"\u0026")
    )
    markup = INDEX_HTML.replace(
        "__PROMPT_HUB_DEVICE_NAME_HTML__",
        html.escape(safe_name),
    ).replace(
        "__PROMPT_HUB_DEVICE_NAME_JSON__",
        script_name,
    )
    return (
        markup.replace("__PROMPT_HUB_USAGE_MODE__", mode)
        .replace("__PROMPT_HUB_DATASET_PATH__", dataset_example)
        .replace("__PROMPT_HUB_MODEL_PATH__", model_example)
    )


def _usage_mode_examples(mode: str) -> tuple[str, str]:
    """Example paths shown in placeholder text; they only illustrate the platform."""
    if mode == "windows_local":
        return "D:/Pictures/my-dataset", "D:/Models/vision_model.onnx"
    if mode == LINUX_LOCAL:
        return "~/Pictures/my-dataset", "~/models/vision_model.onnx"
    return "/Users/your-name/Pictures/my-dataset", "/Users/you/models/vision_model.onnx"
