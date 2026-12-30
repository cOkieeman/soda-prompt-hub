"""Validate image roots, inspect metadata and compare mapped outputs."""

from __future__ import annotations

import hashlib
import os
from io import BytesIO
from pathlib import Path
from typing import TYPE_CHECKING, Any, NamedTuple

from PIL import Image

from prompt_hub.comfy_results import (
    MAX_COMFY_IMAGE_BYTES,
    MAX_COMFY_IMAGE_PIXELS,
    ComfyResultError,
    inspect_comfy_image,
)

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator


IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp"}


class GalleryError(ValueError):
    pass


class GalleryAssetInUseError(GalleryError):
    pass


def _inspect(raw: bytes, filename: str) -> dict[str, Any]:
    try:
        inspected = inspect_comfy_image(raw, filename=filename)
    except ComfyResultError as error:
        raise GalleryError(str(error)) from error
    metadata = inspected["metadata"]
    metadata["recognition_scope"] = (
        "api_prompt_nodes"
        if isinstance(metadata.get("prompt"), dict)
        else "gui_workflow_preserved"
        if metadata.get("workflow")
        else "parameters"
        if metadata.get("parameters")
        else "none"
    )
    metadata["recognition_note"] = (
        "生成摘要来自图片保存的 API prompt、已支持的 GUI 节点或 parameters；原始记录保留。"
        "不保证完整识别自定义节点、条件执行与运行时替换；没有记录时不猜测底模或 LoRA。"
    )
    return inspected


class _PngPixels(NamedTuple):
    mode: str
    size: tuple[int, int]
    rendering: dict[str | tuple[int, int], Any]
    private_chunks: object
    digest: bytes


def _same_output_pixels(
    original: bytes, preview: _PngPixels | None, *, exact_required: bool
) -> bool:
    if exact_required:
        msg = "共享輸出目錄的檔案與 ComfyUI 回傳的圖片不同，請確認目錄與檔案後重試"
        raise GalleryError(msg)
    saved = _png_pixels(original)
    if preview is not None and saved is not None:
        if preview == saved:
            return True
        if preview.size != saved.size or (
            preview.mode == saved.mode and preview.digest != saved.digest
        ):
            return False
    msg = "無法核實暫存預覽與正式輸出是否相同，請檢查正式輸出的檔案和圖片格式"
    raise GalleryError(msg)


def _png_pixels(raw: bytes) -> _PngPixels | None:
    # Pillow decodes higher-depth RGB PNG to 8-bit. Restrict comparison to lossless,
    # single-frame 8-bit modes whose actual pixels and rendering metadata we can verify.
    if (
        len(raw) > MAX_COMFY_IMAGE_BYTES
        or not raw.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
        or not raw.endswith(b"\x00\x00\x00\x00IEND\xaeB`\x82")
        or raw[24:25] != b"\x08"
    ):
        return None
    try:
        with Image.open(BytesIO(raw)) as checked:
            checked.verify()
        with Image.open(BytesIO(raw)) as opened:
            if (
                opened.mode not in {"L", "LA", "RGB", "RGBA"}
                or opened.width * opened.height > MAX_COMFY_IMAGE_PIXELS
                or getattr(opened, "n_frames", 1) != 1
            ):
                return None
            opened.load()
            digest = hashlib.sha256()
            stripe = 64
            for y in range(0, opened.height, stripe):
                digest.update(
                    opened.crop((0, y, opened.width, min(y + stripe, opened.height))).tobytes()
                )
            # Preserve metadata that may affect rendering, including palettes of transparent
            # pixels, colour profiles and EXIF orientation. Comfy's graph text is nonvisual.
            rendering = {k: v for k, v in opened.info.items() if k not in {"prompt", "workflow"}}
            private = getattr(opened, "private_chunks", ())
            return _PngPixels(opened.mode, opened.size, rendering, private, digest.digest())
    except (ValueError, OSError, SyntaxError, Image.DecompressionBombError):
        return None


def _read_mapped_output(root: Path, relative: str) -> tuple[bytes, os.stat_result]:
    candidate = _safe_child(root, relative)
    if candidate is None:
        msg = "找不到已映射的 ComfyUI 成圖，請確認共享輸出目錄後重試"
        raise GalleryError(msg)
    try:
        with candidate.open("rb") as handle:
            before = os.fstat(handle.fileno())
            data = handle.read(MAX_COMFY_IMAGE_BYTES + 1)
        after = candidate.stat()
    except OSError as error:
        msg = "無法讀取已映射的 ComfyUI 成圖，請確認共享輸出目錄後重試"
        raise GalleryError(msg) from error
    if (
        before.st_size != len(data)
        or len(data) > MAX_COMFY_IMAGE_BYTES
        or before.st_size != after.st_size
        or before.st_mtime_ns != after.st_mtime_ns
        or not os.path.samestat(before, after)
    ):
        msg = "共享輸出目錄的檔案與 ComfyUI 回傳的圖片不同，請確認目錄與檔案後重試"
        raise GalleryError(msg)
    return data, after


def _safe_root(root: Path) -> bool:
    try:
        return root.is_absolute() and root.resolve() == root and root.is_dir()
    except (OSError, RuntimeError):
        return False


def _safe_child(root: Path, relative: str) -> Path | None:
    try:
        if not _safe_root(root) or Path(relative).is_absolute() or ".." in Path(relative).parts:
            return None
        candidate = (root / relative).resolve()
        if candidate.is_relative_to(root) and candidate.is_file():
            return candidate
    except (OSError, RuntimeError):
        return None
    return None


def _iter_images(
    source: Path, *, recursive: bool, checkpoint: Callable[[], None]
) -> Iterator[Path]:
    def on_error(error: OSError) -> None:
        raise GalleryError(str(error)) from error

    for directory, dirs, filenames in os.walk(source, followlinks=False, onerror=on_error):
        checkpoint()
        dirs[:] = sorted(name for name in dirs if not (Path(directory) / name).is_symlink())
        for name in sorted(filenames):
            checkpoint()
            path = Path(directory) / name
            if path.suffix.casefold() in IMAGE_SUFFIXES:
                yield path
        if not recursive:
            break
