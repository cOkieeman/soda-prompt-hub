from __future__ import annotations

import hashlib
from contextlib import suppress
from dataclasses import dataclass
from pathlib import PureWindowsPath
from typing import TYPE_CHECKING, Any

from prompt_hub.studio_store import StudioError

if TYPE_CHECKING:
    from collections.abc import Callable
    from pathlib import Path

    from prompt_hub.gallery import GalleryStore
    from prompt_hub.windows_worker_core import ComfyUIClient


def _relative_output(image: dict[str, Any]) -> str:
    folder, filename = image.get("subfolder", ""), image.get("filename")
    if isinstance(folder, str) and isinstance(filename, str):
        directory = PureWindowsPath(folder)
        if (
            filename not in {"", ".", ".."}
            and PureWindowsPath(filename).name == filename
            and not directory.anchor
            and ".." not in directory.parts
            and ":" not in folder + filename
            and all(ch.isprintable() for ch in folder + filename)
        ):
            return (directory / filename).as_posix()
    msg = "ComfyUI 回傳的成圖檔案路徑有誤"
    raise StudioError(msg)


@dataclass(frozen=True)
class ComfyImage:
    raw: bytes
    node_id: str
    descriptor: dict[str, Any]
    saved_outputs: list[dict[str, Any]]
    saved_digest: Callable[[str, dict[str, Any]], bytes]

    def provenance(self) -> dict[str, str]:
        return {
            "node_id": self.node_id,
            "filename": self.descriptor.get("filename", ""),
            "subfolder": self.descriptor.get("subfolder", ""),
            "type": self.descriptor.get("type", "output"),
        }

    def mapped_asset(self, gallery: GalleryStore, root: Path | None) -> dict[str, Any] | None:
        if root is None:
            return None
        if self.descriptor.get("type", "output") == "output":
            return gallery.import_mapped_output(
                self.raw, root=root, relatives=[_relative_output(self.descriptor)]
            )
        # A selected preview can have the same bytes as a SaveImage from this execution.
        saved = {}
        invalid_descriptor = None
        for image in self.saved_outputs:
            try:
                saved[_relative_output(image)] = image
            except StudioError as error:
                invalid_descriptor = error
        asset = gallery.import_mapped_output(
            self.raw,
            root=root,
            relatives=list(saved),
            saved_digest=lambda relative: self.saved_digest(relative, saved[relative]),
        )
        if asset is None and invalid_descriptor is not None:
            raise invalid_descriptor
        return asset


def collect_comfy_images(
    client: ComfyUIClient, outputs: dict[str, Any], selected: str | None
) -> list[ComfyImage]:
    descriptors = [
        (str(node_id), image)
        for node_id, output in outputs.items()
        if isinstance(output, dict)
        for image in output.get("images", [])
        if isinstance(image, dict) and image.get("type", "output") in ("temp", "output")
    ]
    saved = [image for _, image in descriptors if image.get("type", "output") == "output"]
    digests = {}

    def saved_digest(relative: str, descriptor: dict[str, Any]) -> bytes:
        if relative not in digests:
            digests[relative] = hashlib.sha256(client.download_output(descriptor)).digest()
        return digests[relative]

    images = [
        ComfyImage(client.download_output(image), node_id, image, saved, saved_digest)
        for node_id, image in descriptors
        if (node_id == selected if selected else image.get("type", "output") == "output")
    ]
    if selected and not images:
        msg = "所選成圖節點沒有返回圖片，請檢查工作流分支和成圖節點"
        raise StudioError(msg)
    if any(result.descriptor.get("type") == "temp" for result in images):
        for result in images:
            if result.descriptor.get("type", "output") == "output":
                with suppress(StudioError):
                    digests[_relative_output(result.descriptor)] = hashlib.sha256(
                        result.raw
                    ).digest()
    return images
