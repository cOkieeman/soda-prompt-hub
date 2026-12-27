"""Non-destructive illustration screening for a set of tag proposals."""

from __future__ import annotations

from collections import defaultdict
from typing import TYPE_CHECKING, Any

from PIL import Image, ImageChops, ImageFilter, ImageStat

if TYPE_CHECKING:
    from pathlib import Path

Data = dict[str, Any]
OPAQUE = 255
PHOTO_SCORE = 0.70
PROMO_SCORE = 0.35
EDGE_DENSITY = 0.15
FLAT_SHARE = 0.15
ASPECT_TOLERANCE = 0.015
PIXEL_TOLERANCE = 5
STRONG_SUBJECT = 0.72


def inspect_image(path: Path) -> tuple[Data, Image.Image]:
    with Image.open(path) as image:
        alpha = "A" in image.getbands() or "transparency" in image.info
        width, height = image.size
        image.draft("RGB", (192, 128))
        sample = image.resize((192, 128)).convert("RGBA")
        alpha_channel = sample.getchannel("A")
        has_alpha = alpha and alpha_channel.histogram()[OPAQUE] < sample.width * sample.height
        white = Image.new("RGB", sample.size, "white")
        white.paste(sample, mask=alpha_channel)
        edges = white.convert("L").filter(ImageFilter.FIND_EDGES).histogram()
        pixels = white.width * white.height
        colors = white.quantize(16).getcolors() or []
        return {
            "format": image.format,
            "width": width,
            "height": height,
            "alpha": has_alpha,
            "metadata": bool(
                {"parameters", "prompt", "workflow", "xmp", "XML:com.adobe.xmp"} & image.info.keys()
            ),
            "edge_density": round(sum(edges[160:]) / pixels, 4),
            "flat_share": round(max((count for count, _ in colors), default=0) / pixels, 4),
        }, sample


def classify(groups: Data, features: Data) -> str:
    meta = groups.get("meta", {})
    general = groups.get("general", {})
    if meta.get("photo_(medium)", 0) >= PHOTO_SCORE:
        return "疑似实拍照片"
    promo = meta.get("promotional_art", 0) >= PROMO_SCORE
    text = any(
        name in general or name in meta
        for name in ("text", "japanese_text", "english_text", "advertisement")
    )
    layout = features["edge_density"] >= EDGE_DENSITY and features["flat_share"] >= FLAT_SHARE
    if layout and (promo or text) and max(general.values(), default=0) < STRONG_SUBJECT:
        return "疑似文字海报或活动预告"
    return ""


def _similar(a: Data, b: Data, previews: dict[str, Image.Image]) -> bool:
    if a["sha256"] == b["sha256"]:
        return True
    x, y = a["features"], b["features"]
    ratio = x["width"] * y["height"] / (y["width"] * x["height"])
    if abs(ratio - 1) > ASPECT_TOLERANCE:
        return False
    diff = ImageChops.difference(previews[a["path"]], previews[b["path"]])
    return max(ImageStat.Stat(diff).mean) <= PIXEL_TOLERANCE


def _rank(row: Data) -> tuple:
    f = row["features"]
    return (
        not row["screen_reason"],
        f["alpha"],
        f["width"] * f["height"],
        f["format"] == "PNG",
        f["metadata"],
        row["path"],
    )


def screen(rows: list[Data], report: Data, previews: dict[str, Image.Image]) -> None:
    """Only demote verified lookalikes. Avoid transitive matching across edits."""
    hashes = {item["relative_path"]: item for item in report.get("images", [])}
    groups: dict[str, list[Data]] = defaultdict(list)
    for row in rows:
        item = hashes.get(row["path"], {})
        phash = item.get("phash") if item.get("sha256") == row["sha256"] else None
        row["screen_reason"] = classify(row["tags"], row["features"])
        row["recommendation"] = "review" if row["screen_reason"] else "keep"
        groups[phash or row["sha256"]].append(row)
    for group in groups.values():
        leaders: list[Data] = []
        for row in sorted(group, key=_rank, reverse=True):
            best = next((r for r in leaders if _similar(r, row, previews)), None)
            if not best:
                leaders.append(row)
                continue
            best.setdefault("alternates", []).append(row["path"])
            row["preferred"] = best["path"]
            row["recommendation"] = "alternate"
            row["screen_reason"] = "同图备选，优先保留透明度、分辨率、PNG 和元数据"


def _family(tag: str) -> str:
    return tag.lower().removesuffix("_(series)").split("/", 1)[0]


def semantic_review(tags: Data) -> tuple[dict[str, float], list[Data]]:
    """Keep raw votes. Flag possible crossovers for review without deleting them."""
    authors: dict[str, float] = {}
    for group in ("style", "artist"):
        for key, score in tags.get(group, {}).items():
            name = key.removeprefix("artist:").strip().lower()
            authors[name] = max(authors.get(name, 0), score)
    works = tags.get("copyright", {})
    families = {_family(t) for t in works}
    issues = []
    if len(families) > 1:
        issues.append(
            {
                "rule_id": "multiple-franchises",
                "tags": sorted(works, key=works.get, reverse=True),
                "reason": "多作品归属，核对是否联动或低分误判",
            }
        )
    for name in tags.get("character", {}):
        if not families or "_(" not in name or not name.endswith(")"):
            continue
        suffix = _family(name.rsplit("_(", 1)[1][:-1])
        if suffix not in families:
            issues.append(
                {
                    "rule_id": "character-franchise",
                    "tags": [name, *works],
                    "reason": "角色后缀与作品不一致，可能是别名或联动",
                }
            )
    return authors, issues
