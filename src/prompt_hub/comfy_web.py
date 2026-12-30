from prompt_hub.web_resources import read_web_asset

COMFY_STYLES = "\n<style>" + read_web_asset("comfy.css") + "</style>\n"

COMFY_HTML = read_web_asset("comfy.html")

COMFY_SCRIPT = "\n<script>" + read_web_asset("comfy.js") + "</script>\n"
