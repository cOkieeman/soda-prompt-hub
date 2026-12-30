from prompt_hub.web_resources import read_web_asset

LORA_STYLES = "\n<style>" + read_web_asset("lora.css") + "</style>\n"

LORA_HTML = read_web_asset("lora.html")

LORA_SCRIPT = "\n<script>" + read_web_asset("lora.js") + "</script>\n"
