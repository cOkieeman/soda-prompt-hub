"""Adapt the official plugin tree and both exported Skill ZIP layouts for Agent."""

from __future__ import annotations

import re
from pathlib import PurePosixPath
from typing import Any

from prompt_hub.studio_store import StudioError

STUDIO_ID = "image-prompt-studio"
STUDIO_PRESET = {
    "title": "Image Prompt Studio",
    "repository": "cOkieeman/image-prompt-studio",
    "revision": "a614a5106aef97abeca58a918f09e895f91ef668",
}
_STUDIO_NAME = re.compile(r"""^name:[ \t]*["']?image-prompt-studio["']?[ \t]*\r?$""", re.MULTILINE)
_SHARED_CARDS = ("visual-light-color.md", "anime-camera-framing.md", "reverse.md")
_SHORT_IDEA_CHARS = 12

_HUB_FORMAT = """
当前宿主是 Soda Prompt Hub。只依据已勾选的包，用 package_read_file 读取所选模型的规则，
不执行或下载脚本。只给图片、想法模糊或想换光色与构图时，用零脑力模式先给 3 个有明显
区别的编号提案，记住选项，用户回数字就按该方案写词。明确的任务直接处理。
给三项提案时，首行单独写「### 画面提案」，再依次用「1. 」「2. 」「3. 」开头，
每项只用一行白话写出画面、光色和机位，可附核心词。不要加代码围栏或其他列表。
还不知道目标模型时，只在最后另起一行问用哪个绘图模型。
交付最终提示词时默认给 Hub 分栏，每个字段独占一行 Markdown 三级标题，例如 ### 正文。
下一行开始单独的三反引号纯文本代码块。代码块只放提示词，画幅、步数、解释在块外。
ComfyUI 的 MOSS、Krea 2、Anima 依次给出主题与风格、正文、负面词、后缀与署名。
NovelAI 依次给出 Base Prompt、从 Character 1 起连续编号的独立角色栏、UC。角色最多 6 个。
空栏整段省略，无额外 UC 时在块外说明沿用当前设置。质量词和 UC 会影响画风，保留用户
的画风配方和低步数设置。只给提案、讨论或标注时不套用分栏。
"""


def _studio_files(files: dict[str, str], entry: str) -> dict[str, str]:
    """Expose the same read-only document paths for GitHub and portable ZIPs."""
    root = PurePosixPath(entry).parent
    plugin = root.parent.parent if root.parent.name == "skills" else root
    documents = {"SKILL.md": files[entry]}
    for name, text in files.items():
        path = PurePosixPath(name)
        if path.suffix.lower() not in {".md", ".txt"}:
            continue
        if path.is_relative_to(root / "references"):
            key = path.relative_to(root).as_posix()
        elif path.is_relative_to(plugin / "rulepacks"):
            key = path.relative_to(plugin).as_posix()
        else:
            continue
        documents[key] = text
    catalog = "references/catalog.md"
    if catalog in documents:
        documents[catalog] = documents[catalog].replace("../../../rulepacks/", "../rulepacks/")
    return documents


def adapt_studio_package(package: dict[str, Any]) -> None:
    """Use only the studio entrypoint, never concatenate the nested rulepack skills."""
    files = package["files"]
    entry = next(
        (
            name
            for name, text in files.items()
            if PurePosixPath(name).name.upper() == "SKILL.MD" and _STUDIO_NAME.search(text[:512])
        ),
        None,
    )
    if not entry:
        return
    documents = _studio_files(files, entry)
    variant = "skill"
    if "references/model-rules.md" in documents:
        variant = "sfw"
    elif any(name.startswith("rulepacks/") for name in documents):
        variant = "full"
    label = {"sfw": "SFW", "full": "Full", "skill": "SKILL.md"}[variant]
    package.update(
        title=f"Image Prompt Studio · {label}",
        prompt_studio=variant,
        instructions=documents["SKILL.md"][:160000],
        files=documents,
        tool_files=[],
    )


def validate_studio_preset(package: dict[str, Any]) -> None:
    if package.get("prompt_studio") != "full" or any(
        f"references/{name}" not in package["files"] for name in (*_SHARED_CARDS, "catalog.md")
    ):
        msg = "Image Prompt Studio 預設缺少主入口或參考卡，請重新下載或匯入官方 ZIP"
        raise StudioError(msg)


def _active_references(text: str, *, has_images: bool) -> list[str]:
    # Keep routine edits light. Both cards help with brainstorming, numbered
    # follow-ups and image analysis. All references remain accessible by tool.
    names = ["catalog.md", "nai5-web-summary.md"]
    explore = (
        has_images
        or len(text) <= _SHORT_IDEA_CHARS
        or re.search(
            r"方案|氛[围圍]|提案|抽卡|[脑腦]力|[灵靈]感|反推|brainstorm", text, re.IGNORECASE
        )
    )
    if explore or re.search(
        r"光|色|影|塑料|[质質]感|大[气氣]|light|color|palette", text, re.IGNORECASE
    ):
        names.append("visual-light-color.md")
    if explore or re.search(
        r"[镜鏡]|[构構][图圖]|[视視]角|[画畫]幅|机位|機位|anima|nai|framing|camera|view",
        text,
        re.IGNORECASE,
    ):
        names.append("anime-camera-framing.md")
    if has_images:
        names.append("reverse.md")
    return names


def studio_context(packages: list[dict[str, Any]], *, text: str, has_images: bool) -> str:
    selected = [package for package in packages if package.get("prompt_studio")]
    if not selected:
        return ""
    if len(selected) > 1:
        msg = "請只勾選一個 Image Prompt Studio 版本"
        raise StudioError(msg)
    files = selected[0]["files"]
    parts = []
    for name in _active_references(text, has_images=has_images):
        path = f"references/{name}"
        if path in files:
            parts.append(path + "\n" + files[path][:16000])
    if "references/model-rules.md" in files:
        parts.append("SFW 包请按目标模型读取 references/model-rules.md 的对应规则。")
    if not all(f"references/{name}" in files for name in _SHARED_CARDS):
        parts.append("共享参考卡不完整。需要完整规则时，请提示用户导入 SFW 或 Full ZIP。")
    if "rulepacks/nai5-skill/SKILL.md" in files:
        parts.append("N1 可按需读取 rulepacks/nai5-skill/SKILL.md。")
    elif not any(package.get("catalog_id") == "nai5" for package in packages):
        parts.append("工作室未内置 N1 全文。未另选 NAI5 规则时请说明仅给通用草案。")
    parts.append(_HUB_FORMAT)
    return "\n\n" + "\n\n".join(parts)
