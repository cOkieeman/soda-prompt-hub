"""Prompt Hub local knowledge service."""

from importlib.metadata import PackageNotFoundError, version

try:
    __version__ = version("prompt-hub") or "0+unknown"
except (PackageNotFoundError, KeyError):  # Missing package or incomplete metadata
    __version__ = "0+unknown"
