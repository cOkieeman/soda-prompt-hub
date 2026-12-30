from __future__ import annotations

from prompt_hub.local_model import DEFAULT_LM_STUDIO_URL
from prompt_hub.pairing_web import PAIRING_HTML, PAIRING_SCRIPT, PAIRING_STYLES
from prompt_hub.web_resources import read_web_asset

REMOTE_STYLES = "\n<style>" + read_web_asset("remote.css") + "</style>\n"

REMOTE_HTML = read_web_asset("remote.html").replace("__LM_STUDIO_URL__", DEFAULT_LM_STUDIO_URL)

REMOTE_SCRIPT = "\n<script>" + read_web_asset("remote.js") + "</script>\n"

REMOTE_HTML = REMOTE_HTML.replace("<!-- PAIRING_GUIDE -->", PAIRING_HTML)
REMOTE_STYLES += PAIRING_STYLES
REMOTE_SCRIPT += PAIRING_SCRIPT
