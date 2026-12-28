"""Build signed, cumulative, same-version patches from verified Windows payloads."""

from __future__ import annotations

import argparse
import base64
import hashlib
import importlib.util
import io
import json
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

ROOT = Path(__file__).resolve().parents[1]
UPDATES = ROOT / "deploy/windows-shell/Updates"
SPEC = importlib.util.spec_from_file_location("soda_apply", UPDATES / "apply.py")
if SPEC is None or SPEC.loader is None:
    raise ImportError("Missing Windows patch helper")
helper = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(helper)
MAX_NOTE_BYTES = 3000
BLOCK = 64 * 1024
WINDOW = 4 * 1024 * 1024


def compact(value: object) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def inventory(root: Path) -> dict[str, str]:
    manifest = root / helper.MANIFEST
    entries = {
        path: sha
        for sha, path in (
            line.split("  ", 1) for line in manifest.read_text(encoding="utf-8-sig").splitlines()
        )
    }
    entries[helper.MANIFEST] = helper.digest(manifest)
    return entries


def chunks(old: bytes, new: bytes, blobs: dict[str, bytes]) -> list:
    """Reuse contiguous blocks even when a launcher section has shifted."""
    blocks = []
    pending = bytearray()

    def flush() -> None:
        if pending:
            key = hashlib.sha256(pending).hexdigest()
            blobs[key] = bytes(pending)
            blocks.append(key)
            pending.clear()

    pos = 0
    for offset in range(0, len(new), BLOCK):
        data = new[offset : offset + BLOCK]
        found = (
            pos if old.startswith(data, pos) else old.find(data, max(0, pos - WINDOW), pos + WINDOW)
        )
        if found < 0:
            pending.extend(data)
            pos += len(data)
            continue
        flush()
        if blocks and isinstance(blocks[-1], list) and sum(blocks[-1]) == found:
            blocks[-1][1] += len(data)
        else:
            blocks.append([found, len(data)])
        pos = found + len(data)
    flush()
    return blocks


def difference(base: Path, target: Path, blobs: dict[str, bytes]) -> tuple[str, list]:
    previous = inventory(base)
    wanted = inventory(target)
    if previous.keys() - wanted.keys():
        raise ValueError("Files removed. Use a full installer for this release.")
    mode = json.loads((target / "INSTALL_MODE.json").read_bytes())
    changes = []
    for name, digest in wanted.items():
        if digest == previous.get(name):
            continue
        path = helper.destination(target, name, mode["product"], mode["version"])
        old = helper.destination(base, name, mode["product"], mode["version"])
        if helper.digest(path) != digest or (
            helper.digest(old) if old.exists() else None
        ) != previous.get(name):
            raise ValueError(f"Payload manifest mismatch: {name}")
        blocks = chunks(old.read_bytes() if old.exists() else b"", path.read_bytes(), blobs)
        changes.append(
            {
                "file": name,
                "old": previous.get(name),
                "new": digest,
                "size": path.stat().st_size,
                "blocks": blocks,
            }
        )
    if not changes or changes[-1]["file"] != helper.MANIFEST:
        raise ValueError("No changes found")
    return previous[helper.MANIFEST], changes


def pack(bases: list[Path], target: Path) -> tuple[dict, bytes]:
    mode = json.loads((target / "INSTALL_MODE.json").read_bytes())
    revision = int((target / "updates/revision.txt").read_text())
    blobs: dict[str, bytes] = {}
    plans = dict(difference(root.resolve(), target.resolve(), blobs) for root in bases)
    spec = {
        "format": helper.FORMAT,
        "product": mode["product"],
        "version": mode["version"],
        "revision": revision,
        "bases": plans,
    }
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        for name, data in [
            ("plan.json", compact(spec)),
            *(("data/" + key, value) for key, value in sorted(blobs.items())),
        ]:
            archive.writestr(
                zipfile.ZipInfo(name), data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9
            )
    if output.tell() > helper.MAX_PACKAGE:
        raise ValueError("Patch exceeds 32 MiB. Use a full installer.")
    return spec, output.getvalue()


def sign(data: bytes, shell: str) -> bytes:
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "description.json"
        path.write_bytes(data)
        signature = subprocess.check_output(  # noqa: S603 - local release signing tool
            [
                shell,
                "-NoProfile",
                "-NonInteractive",
                "-File",
                str(ROOT / "scripts/sign_windows_update.ps1"),
                "-InputFile",
                str(path),
            ],
            timeout=30,
        ).strip()
    verify(data, signature)
    return compact({"data": base64.b64encode(data).decode(), "signature": signature.decode()})


def verify(data: bytes, signature: bytes) -> None:
    public = (
        (UPDATES / "UpdateCatalog.cs")
        .read_text(encoding="utf8")
        .split('PublicKey = "', 1)[1]
        .split('"', 1)[0]
    )
    key = serialization.load_der_public_key(base64.b64decode(public))
    key.verify(
        base64.b64decode(signature, validate=True),
        data,
        padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=padding.PSS.DIGEST_LENGTH),
        hashes.SHA256(),
    )


def bootstrap(asset: Path, compiler: Path) -> None:
    header, payload = asset.read_bytes().split(b"\n", 1)
    envelope = json.loads(header)
    description = base64.b64decode(envelope["data"], validate=True)
    verify(description, envelope["signature"].encode())
    info = json.loads(description)
    if hashlib.sha256(payload).hexdigest() != info["Sha256"]:
        raise ValueError("Invalid patch hash")
    with tempfile.TemporaryDirectory() as tmp:
        data = Path(tmp) / "payload.zip"
        data.write_bytes(payload)
        subprocess.run(  # noqa: S603 - local Inno Setup compiler, no shell
            [
                str(compiler),
                "/Q",
                f"/DProduct={info['Product']}",
                f"/DBaseVersion={info['Version']}",
                f"/DRevision={info['Revision']}",
                f"/DOutputRoot={asset.parent.resolve()}",
                f"/DPatchSHA={info['Sha256']}",
                f"/DPatchFile={data}",
                str(ROOT / "deploy/windows-installer/update.iss"),
            ],
            check=True,
        )


def build(bases: list[Path], target: Path, output: Path, notes: str, shell: str) -> Path:
    spec, payload = pack(bases, target)
    product, version, revision = spec["product"], spec["version"], spec["revision"]
    name = f"Soda-{product}-{version}"
    output.mkdir(parents=True, exist_ok=True)
    sha = hashlib.sha256(payload).hexdigest()
    if len(notes.encode("utf-16-le")) > MAX_NOTE_BYTES:
        raise ValueError("Release notes too long")
    info = compact(
        {
            "Product": product,
            "Version": version,
            "Revision": revision,
            "Notes": notes,
            "Size": len(payload),
            "Sha256": sha,
        }
    )
    with tempfile.TemporaryDirectory() as tmp:
        patch = Path(tmp) / "payload.zip"
        patch.write_bytes(payload)
        for base in bases:
            helper.install(base, product, patch, sha, check=True)
    header = sign(info, shell)
    asset = output / f"{name}-r{revision}.sodapatch"
    asset.write_bytes(header + b"\n" + payload)
    (output / f"{name}.json").write_bytes(header)
    sys.stdout.write(
        f"{asset.name} {asset.stat().st_size:,} bytes ({len(bases)} supported bases)\n"
    )
    return asset


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", action="append", type=Path, required=True)
    parser.add_argument("--target", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--notes", required=True)
    parser.add_argument("--pwsh", default="pwsh.exe")
    parser.add_argument(
        "--iscc", type=Path, help="Also create a one-time upgrade EXE using Inno Setup"
    )
    args = parser.parse_args()
    package = build(args.base, args.target, args.output, args.notes, args.pwsh)
    if args.iscc:
        bootstrap(package, args.iscc)
