from __future__ import annotations

from prompt_hub.web_resources import read_web_asset

GALLERY_STYLES = (
    f"<style>{read_web_asset('gallery.css')}\n{read_web_asset('gallery_viewer.css')}</style>"
)
GALLERY_SCRIPT = (
    f"<script>{read_web_asset('gallery_wall_layout.js')}\n"
    f"{read_web_asset('gallery.js')}\n{read_web_asset('gallery_viewer.js')}</script>"
)

GALLERY_HTML = read_web_asset("gallery.html")
