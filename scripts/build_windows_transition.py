"""Build the one-time signed Windows 1.4.0 -> 1.4.1 update.

The legacy updater only understands its own base. It installs the new host
and code normally. Before starting services that host finalizes a separately
signed, closed set of version metadata. No Python runtime or user files move.
Run as python -m scripts.build_windows_transition with the newest base last.
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import json
import shutil
import tempfile
from pathlib import Path

from scripts.build_windows_update import bootstrap, build, compact, helper, inventory, sign

MARKER = "desktop-ui/transition-1.4.1.sodameta"
REVISION = "updates/revision.txt"


def metadata_files(product: str, version: str) -> set[str]:
    files = {"INSTALL_MODE.json", "worker/RELEASE.json", REVISION}
    if product == "desktop":
        files.update({"core/pyproject.toml", "core/README.md", "core/RELEASE.json"})
        folder = f"runtime/python/Lib/site-packages/prompt_hub-{version}.dist-info"
        files.update(
            f"{folder}/{name}"
            for name in (
                "METADATA",
                "RECORD",
                "entry_points.txt",
                "INSTALLER",
                "WHEEL",
                "REQUESTED",
            )
        )
    return files


def _signed_metadata(product: str, document: dict, shell: str) -> bytes:
    payload = gzip.compress(compact(document), mtime=0)
    description = compact(
        {
            "Product": product + "-metadata",
            "Version": "1.4.1",
            "Revision": 1,
            "Notes": "Version metadata only",
            "Size": len(payload),
            "Sha256": hashlib.sha256(payload).hexdigest(),
        }
    )
    return sign(description, shell) + b"\n" + payload


def _copy(original: Path, dest: Path, name: str, expected: str) -> None:
    if Path(name).is_absolute() or ".." in Path(name).parts or ":" in name or "\\" in name:
        raise ValueError(name)
    out = dest / name
    out.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(original / name, out)
    if helper.digest(out) != expected:
        raise ValueError(name)


def stage(bases: list[Path], target: Path, dest: Path, shell: str) -> None:
    mode = json.loads((target / "INSTALL_MODE.json").read_bytes())
    product = mode["product"]
    if (
        product not in helper.HOSTS
        or mode["version"] != "1.4.1"
        or int((target / REVISION).read_text()) != 1
    ):
        msg = "Expected the 1.4.1 revision 1 payload"
        raise ValueError(msg)
    previous = [inventory(base) for base in bases]
    for base in bases:
        old = json.loads((base / "INSTALL_MODE.json").read_bytes())
        if old["product"] != product or old["version"] != "1.4.0":
            msg = "All bases must be the same 1.4.0 product"
            raise ValueError(msg)
    final = inventory(target)
    before = metadata_files(product, "1.4.0")
    after = metadata_files(product, "1.4.1")
    interim = {name: h for name, h in final.items() if name not in after | {helper.MANIFEST}}
    for name in sorted(before):
        if name == REVISION:
            (dest / name).parent.mkdir(exist_ok=True, parents=True)
            (dest / name).write_bytes(b"7\n" if product == "desktop" else b"6\n")
        else:
            _copy(bases[-1], dest, name, previous[-1][name])
        interim[name] = helper.digest(dest / name)
    for name, expected in interim.items():
        if name not in before and any(old.get(name) != expected for old in previous):
            _copy(target, dest, name, expected)
    manifest = "".join(f"{value}  {name}\n" for name, value in sorted(interim.items())).encode()

    def contents(name: str) -> str:
        data = (target / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != final[name]:
            raise ValueError(name)
        return base64.b64encode(data).decode("ascii")

    marker = _signed_metadata(
        product,
        {
            "OldManifest": hashlib.sha256(manifest).hexdigest(),
            "Before": {name: interim[name] for name in sorted(before)},
            "After": {name: contents(name) for name in sorted(after)},
            "FinalManifest": contents(helper.MANIFEST),
        },
        shell,
    )
    (dest / MARKER).parent.mkdir(parents=True, exist_ok=True)
    (dest / MARKER).write_bytes(marker)
    line = f"{helper.digest(dest / MARKER)}  {MARKER}\n".encode()
    (dest / helper.MANIFEST).write_bytes(manifest + line)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", action="append", type=Path, required=True)
    parser.add_argument("--target", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--notes", required=True)
    parser.add_argument("--pwsh", default="pwsh.exe")
    parser.add_argument("--iscc", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temporary:
        root = Path(temporary)
        stage(args.base, args.target, root, args.pwsh)
        patch = build(args.base, root, args.output, args.notes, args.pwsh)
        if args.iscc:
            bootstrap(patch, args.iscc)
