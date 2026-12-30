from prompt_hub.web_resources import read_web_asset

SOURCE_CENTER_STYLES = "<style>" + read_web_asset("source_center.css") + "</style>"

SOURCE_CENTER_HTML = read_web_asset("source_center.html")

SOURCE_CENTER_SCRIPT = "<script>" + read_web_asset("source_center.js") + "</script>"
