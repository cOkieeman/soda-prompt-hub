from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from scripts.build_windows_update import BLOCK, chunks, helper, pack

from prompt_hub.api import create_app
from prompt_hub.background_jobs import BackgroundJobStore


def manifest(folder: Path):
    paths = [p for p in folder.rglob("*") if p.is_file() and p.name != helper.MANIFEST]
    (folder / helper.MANIFEST).write_text(
        "".join(f"{helper.digest(p)}  {p.relative_to(folder).as_posix()}\n" for p in sorted(paths)),
        encoding="utf-8",
    )


@pytest.fixture
def patch_files(tmp_path):
    base = tmp_path / "installed"
    (base / "desktop-ui").mkdir(parents=True)
    (base / "INSTALL_MODE.json").write_text(json.dumps({"product": "desktop", "version": "1.4.0"}))
    (base / "desktop-ui/desktop.js").write_bytes(b"old")
    (base / "Soda Prompt Hub.exe").write_bytes(b"old" + b"abcdefgh" * (BLOCK * 4))
    manifest(base)
    target = tmp_path / "patched"
    shutil.copytree(base, target)
    (target / "updates").mkdir()
    (target / "updates/revision.txt").write_bytes(b"2\n")
    (target / "desktop-ui/desktop.js").write_bytes(b"new")
    (target / "Soda Prompt Hub.exe").write_bytes(
        b"new header" + (base / "Soda Prompt Hub.exe").read_bytes()[3:]
    )
    manifest(target)
    _, data = pack([base], target)
    archive = tmp_path / "patch.zip"
    archive.write_bytes(data)
    return base, target, archive, hashlib.sha256(data).hexdigest()


@pytest.mark.parametrize("product", ["desktop", "worker"])
def test_install_error_log_does_not_persist_private_details(tmp_path, monkeypatch, product):
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    helper.log_install_failure(product, OSError(28, "token=private", "private.txt"))
    folder = tmp_path / "Soda Prompt Hub"
    if product == "worker":
        folder /= "Compute Worker"
    text = (folder / "Logs" / "update.log").read_text(encoding="utf-8")
    assert "更新失败 OSError Errno 28" in text
    assert "private" not in text


def test_incremental_upgrade_and_no_downgrade(patch_files):
    base, target, patch, sha = patch_files
    original = (base / helper.MANIFEST).read_bytes()
    private = base / "worker-config.json"
    private.write_bytes(b"untouched")
    helper.install(base, "desktop", patch, sha, check=True)
    assert (base / helper.MANIFEST).read_bytes() == original
    assert not (base / "updates").exists()
    helper.install(base, "desktop", patch, sha)
    for path in target.rglob("*"):
        if path.is_file():
            assert (base / path.relative_to(target)).read_bytes() == path.read_bytes()
    assert private.read_bytes() == b"untouched"
    with pytest.raises(helper.UpdateError, match="重复"):
        helper.install(base, "desktop", patch, sha)


def test_repackaged_core_cannot_use_original_patch(patch_files):
    base, _, patch, sha = patch_files
    (base / "core").mkdir()
    (base / "core/local.py").write_bytes(b"local")
    manifest(base)
    original = (base / helper.MANIFEST).read_bytes()
    with pytest.raises(helper.UpdateError, match="没有匹配的增量包"):
        helper.install(base, "desktop", patch, sha)
    assert (base / helper.MANIFEST).read_bytes() == original
    assert not (base / "updates").exists()


def test_binary_update_reuses_unchanged_regions():
    old = b"A" * BLOCK + b"B" * BLOCK + b"C" * BLOCK
    data = {}
    assert chunks(old, old, data) == [[0, len(old)]]
    assert data == {}
    result = chunks(old, b"changed" + old, data)
    assert result[1] == [BLOCK - 7, BLOCK * 2 + 7]
    assert len(data) == 1


def test_corrupt_download_wrong_product_and_local_edit(patch_files):
    base, _, patch, sha = patch_files
    with pytest.raises(helper.UpdateError, match="校验"):
        helper.install(base, "desktop", patch, "0" * 64)
    with pytest.raises(helper.UpdateError, match="版本"):
        helper.install(base, "worker", patch, sha)
    script = base / "desktop-ui/desktop.js"
    script.write_bytes(b"local")
    with pytest.raises(helper.UpdateError, match="变动"):
        helper.install(base, "desktop", patch, sha)
    assert script.read_bytes() == b"local"
    assert not (base / "updates").exists()


def test_write_failure_restores_old_program_and_manifest(patch_files, monkeypatch):
    base, _, patch, sha = patch_files
    old = {p: p.read_bytes() for p in base.rglob("*") if p.is_file()}
    replace = Path.replace

    def reject_manifest(self, target):
        if target.name == helper.MANIFEST and self.name.startswith("new-"):
            reason = "simulated lock"
            raise PermissionError(reason)
        return replace(self, target)

    monkeypatch.setattr(Path, "replace", reject_manifest)
    with pytest.raises(helper.UpdateError, match="恢复"):
        helper.install(base, "desktop", patch, sha)
    assert {p: p.read_bytes() for p in base.rglob("*") if p.is_file()} == old


@pytest.mark.parametrize(
    "name",
    [
        "desktop-ui/../worker-config.json",
        "desktop-ui//a",
        "desktop-ui/a:stream",
        "/absolute",
        "worker/worker-config.json",
        "runtime/python/python.exe",
        "updates/other.exe",
        "desktop-ui/CON",
        "desktop-ui/.. /b",
    ],
)
def test_restricted_destinations(tmp_path, name):
    with pytest.raises(helper.UpdateError):
        helper.destination(tmp_path, name, "desktop", "1.4.0")


def test_update_idle_waits_for_job_completion(settings):
    with TestClient(create_app(settings)) as client:
        jobs = BackgroundJobStore(settings.database_path)
        path = "/api/system/update-idle"
        assert client.get(path).json() is True
        jobs.enqueue("test_update_only", {})
        assert client.get(path).json() is False
        job = jobs.claim_next({"test_update_only"})
        assert client.get(path).json() is False
        jobs.complete(job["job_id"], {})
        assert client.get(path).json() is True
