"""In-app pairing guide; credentials stay in the operating system."""

from prompt_hub.web_resources import read_web_asset

PAIRING_HTML = read_web_asset("pairing.html")

PAIRING_STYLES = "\n<style>" + read_web_asset("pairing.css") + "</style>\n"

PAIRING_SCRIPT = "\n<script>" + read_web_asset("pairing.js") + "</script>\n"
