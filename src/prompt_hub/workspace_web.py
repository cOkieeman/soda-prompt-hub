from prompt_hub.web_resources import read_web_asset

WORKSPACE_HTML = read_web_asset("workspace.html")

WORKSPACE_STYLES = "\n<style>" + read_web_asset("workspace.css") + "</style>\n"

WORKSPACE_SCRIPT = "\n<script>" + read_web_asset("workspace.js") + "</script>\n"
