from prompt_hub.web_resources import read_web_asset

OPTIONAL_MODELS_STYLES = "<style>" + read_web_asset("optional_models.css") + "</style>"
OPTIONAL_MODELS_SCRIPT = "<script>" + read_web_asset("optional_models.js") + "</script>"
OPTIONAL_MODELS_HTML = read_web_asset("optional_models.html")
