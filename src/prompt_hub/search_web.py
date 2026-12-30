from prompt_hub.web_resources import read_web_asset

SEARCH_STYLES = "\n<style>" + read_web_asset("search.css") + "</style>\n"

SEARCH_HTML = read_web_asset("search.html")

SEARCH_SCRIPT = "\n<script>" + read_web_asset("search.js") + "</script>\n"
