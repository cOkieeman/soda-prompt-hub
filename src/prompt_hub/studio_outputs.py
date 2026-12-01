from __future__ import annotations

from contextlib import suppress
from dataclasses import dataclass
from pathlib import PureWindowsPath
from typing import TYPE_CHECKING, Any

from prompt_hub.studio_store import StudioError

if TYPE_CHECKING:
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
                self.raw, root=root, relatives=[_relative_output(self.descriptor)], required=True
            )
        # A selected preview can have the same bytes as a SaveImage from this execution.
        relatives = []
        for image in self.saved_outputs:
            with suppress(StudioError):
                relatives.append(_relative_output(image))
        if relatives:
            return gallery.import_mapped_output(
                self.raw, root=root, relatives=relatives, required=False
            )
        return None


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
    images = [
        ComfyImage(client.download_output(image), node_id, image, saved)
        for node_id, image in descriptors
        if (node_id == selected if selected else image.get("type", "output") == "output")
    ]
    if selected and not images:
        msg = "所選成圖節點沒有返回圖片，請檢查工作流分支和成圖節點"
        raise StudioError(msg)
    return images
