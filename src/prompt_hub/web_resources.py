"""Read packaged web resources without a browser-side fetch or a Node build."""

import re
from importlib.resources import files

_ASSET_ROOT = files("prompt_hub").joinpath("web_assets")
# Entries name their own ordered, single-level parts. No globbing or recursive expansion.
_INCLUDE = re.compile(r"^[ \t]*/\* @include (\w+)/(\w+\.(?:js|css)) \*/\n", re.MULTILINE)


def _read_part(match: re.Match[str]) -> str:
    return _ASSET_ROOT.joinpath(match[1]).joinpath(match[2]).read_text(encoding="utf-8")


def read_web_asset(name: str) -> str:
    source = _ASSET_ROOT.joinpath(name).read_text(encoding="utf-8")
    if "/* @include " in source:
        return _INCLUDE.sub(_read_part, source)
    return source
