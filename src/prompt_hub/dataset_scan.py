"""Inspect images and group duplicates for the workspace scanner."""

from __future__ import annotations

import hashlib
from collections import defaultdict
from typing import TYPE_CHECKING, Any

import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping
    from pathlib import Path


NEAR_DUPLICATE_DISTANCE = 5
MAX_CAPTION_CHARS = 12000


def _inspect_image(
    source: Path,
    image_path: Path,
    *,
    caption_path: Path | None,
    thumbnails_root: Path,
) -> dict[str, Any]:
    relative = image_path.relative_to(source).as_posix()
    digest = _sha256(image_path)
    record: dict[str, Any] = {
        "relative_path": relative,
        "filename": image_path.name,
        "bytes": image_path.stat().st_size,
        "sha256": digest,
        "phash": "",
        "width": 0,
        "height": 0,
        "format": "",
        "valid": False,
        "error": "",
        "caption_status": "missing",
        "caption_path": "",
        "caption": "",
        "thumbnail": "",
    }
    if caption_path is not None:
        record["caption_status"] = "paired"
        record["caption_path"] = caption_path.relative_to(source).as_posix()
        record["caption"] = caption_path.read_text(encoding="utf-8", errors="replace")[
            :MAX_CAPTION_CHARS
        ]
    try:
        with Image.open(image_path) as opened:
            image = ImageOps.exif_transpose(opened)
            image.load()
            record["width"], record["height"] = image.size
            record["format"] = str(opened.format or image_path.suffix.lstrip(".")).upper()
            record["phash"] = _phash(image)
            thumbnail_name = f"{digest[:20]}.webp"
            thumbnail_path = thumbnails_root / thumbnail_name
            if not thumbnail_path.exists():
                thumbnail = image.convert("RGB")
                thumbnail.thumbnail((512, 512), Image.Resampling.LANCZOS)
                thumbnail.save(thumbnail_path, "WEBP", quality=82, method=4)
            record["thumbnail"] = f"thumbnails/{thumbnail_name}"
            record["valid"] = True
    except (OSError, ValueError, UnidentifiedImageError) as error:
        record["error"] = str(error)[:500]
    return record


def _exact_duplicate_groups(records: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    grouped: dict[str, list[str]] = defaultdict(list)
    for record in records:
        grouped[str(record["sha256"])].append(str(record["relative_path"]))
    return [
        {"sha256": digest, "files": sorted(files)}
        for digest, files in sorted(grouped.items())
        if len(files) > 1
    ]


def _near_duplicate_groups(records: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    hash_files: dict[int, list[Mapping[str, Any]]] = defaultdict(list)
    for record in records:
        value = str(record.get("phash", ""))
        if value:
            hash_files[int(value, 16)].append(record)
    tree: _BKTree | None = None
    groups: list[dict[str, Any]] = []
    for value in sorted(hash_files):
        same_hash_by_sha: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
        for record in hash_files[value]:
            same_hash_by_sha[str(record["sha256"])].append(record)
        digest_groups = list(same_hash_by_sha.values())
        for index, left in enumerate(digest_groups):
            groups.extend(
                {
                    "distance": 0,
                    "left_phash": f"{value:016x}",
                    "right_phash": f"{value:016x}",
                    "left_files": sorted(str(item["relative_path"]) for item in left),
                    "right_files": sorted(str(item["relative_path"]) for item in right),
                }
                for right in digest_groups[index + 1 :]
            )
        matches = tree.search(value, NEAR_DUPLICATE_DISTANCE) if tree is not None else []
        for other, distance in matches:
            left = hash_files[other]
            right = hash_files[value]
            groups.append(
                {
                    "distance": distance,
                    "left_phash": f"{other:016x}",
                    "right_phash": f"{value:016x}",
                    "left_files": sorted(str(item["relative_path"]) for item in left),
                    "right_files": sorted(str(item["relative_path"]) for item in right),
                }
            )
        if tree is None:
            tree = _BKTree(value)
        else:
            tree.add(value)
    return groups


class _BKTree:
    def __init__(self, value: int) -> None:
        self.value = value
        self.children: dict[int, _BKTree] = {}

    def add(self, value: int) -> None:
        node = self
        while True:
            distance = _hamming(node.value, value)
            child = node.children.get(distance)
            if child is None:
                node.children[distance] = _BKTree(value)
                return
            node = child

    def search(self, value: int, limit: int) -> list[tuple[int, int]]:
        distance = _hamming(self.value, value)
        matches = [(self.value, distance)] if distance <= limit else []
        for edge, child in self.children.items():
            if distance - limit <= edge <= distance + limit:
                matches.extend(child.search(value, limit))
        return matches


def _phash(image: Image.Image) -> str:
    size = 32
    low_frequency_size = 8
    grayscale = image.convert("L").resize((size, size), Image.Resampling.LANCZOS)
    pixels = np.asarray(grayscale, dtype=np.float64)
    positions = np.arange(size, dtype=np.float64)
    frequencies = np.arange(low_frequency_size, dtype=np.float64)[:, np.newaxis]
    basis = np.cos(np.pi * (2 * positions + 1) * frequencies / (2 * size))
    basis[0] *= np.sqrt(1 / size)
    basis[1:] *= np.sqrt(2 / size)
    low_frequency = basis @ pixels @ basis.T
    median = float(np.median(low_frequency[1:, :]))
    bits = low_frequency > median
    value = 0
    for bit in bits.flat:
        value = (value << 1) | int(bit)
    return f"{value:016x}"


def _hamming(left: int, right: int) -> int:
    return (left ^ right).bit_count()


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()
