"""Apply signed updates to Windows installations using only the embedded Python library.

A trusted caller (the pinned launcher or first-update installer) supplies the archive
digest. No URLs, executable commands, user paths or hooks are read from the patch.
"""

from __future__ import annotations

import argparse
import ctypes
import hashlib
import io
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import zipfile
from contextlib import contextmanager, suppress
from datetime import UTC, datetime
from pathlib import Path, PureWindowsPath
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Iterator

HOSTS = {"desktop": "Soda Prompt Hub.exe", "worker": "Soda Compute Worker.exe"}
MANIFEST = "PACKAGE_MANIFEST.sha256"
MAX_PACKAGE = 32 * 1024 * 1024
ERROR_ALREADY_EXISTS = 183
MAX_OUTPUT = 512 * 1024 * 1024
REPARSE = stat.FILE_ATTRIBUTE_REPARSE_POINT
FORMAT = "soda-windows-patch-v1"


class UpdateError(ValueError):
    """The update cannot safely proceed."""


class RestoreError(UpdateError):
    """Keep staged backups for recovery if a locked file blocks rollback."""


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def destination(root: Path, name: str, product: str, version: str) -> Path:
    parts = name.split("/")
    if (
        "\\" in name
        or ":" in name
        or any(
            not part or part.endswith((".", " ")) or PureWindowsPath(part).is_reserved()
            for part in parts
        )
    ):
        raise UpdateError("更新包含不合法的路径。")
    allowed = {
        HOSTS[product],
        MANIFEST,
        "updates/revision.txt",
        "updates/apply.py",
        "worker/MANIFEST.sha256",
        "worker/prompt_hub_worker.py",
        "worker/README-WINDOWS.md",
        "worker/0-首次配置.bat",
    }
    if product == "desktop":
        allowed.update(
            {
                "core/MANIFEST.sha256",
                f"runtime/python/Lib/site-packages/prompt_hub-{version}.dist-info/RECORD",
            }
        )
    if (
        name not in allowed
        and not name.startswith("desktop-ui/")
        and not (
            product == "desktop"
            and name.startswith(
                ("core/src/prompt_hub/", "runtime/python/Lib/site-packages/prompt_hub/")
            )
        )
    ):
        raise UpdateError(f"文件不属于程序更新范围：{name}")
    target = root
    for part in parts:
        target /= part
        try:
            attrs = target.lstat()
        except FileNotFoundError:
            continue
        if stat.S_ISLNK(attrs.st_mode) or getattr(attrs, "st_file_attributes", 0) & REPARSE:
            raise UpdateError(f"更新路径含链接或重定向：{name}")
    if not target.resolve().is_relative_to(root) or target.is_dir():
        raise UpdateError(f"更新路径不可用：{name}")
    return target


def read_patch(patch: Path, expected: str) -> zipfile.ZipFile:
    if patch.stat().st_size > MAX_PACKAGE:
        raise UpdateError("更新包过大。")
    data = patch.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected.lower():
        raise UpdateError("更新校验失败，请重新下载。")
    archive = zipfile.ZipFile(io.BytesIO(data))
    if sum(i.file_size for i in archive.infolist()) > MAX_OUTPUT:
        raise UpdateError("更新解压内容过大。")
    return archive


def select_plan(root: Path, product: str, archive: zipfile.ZipFile) -> list[tuple[Path, dict]]:
    mode = json.loads((root / "INSTALL_MODE.json").read_bytes())
    version = mode["version"]
    plan = json.loads(archive.read("plan.json"))
    if (
        mode.get("product") != product
        or plan["format"] != FORMAT
        or plan["product"] != product
        or plan["version"] != version
    ):
        raise UpdateError("更新包与当前安装版本不匹配。")
    revision = destination(root, "updates/revision.txt", product, version)
    if revision.exists() and int(revision.read_text()) >= plan["revision"]:
        raise UpdateError("已安装相同或更新的修订版，无需重复更新。")
    base = digest(destination(root, MANIFEST, product, version))
    entries = plan["bases"].get(base)
    if not entries or entries[-1]["file"] != MANIFEST:
        raise UpdateError("这个安装版本没有匹配的增量包，请检查版本或使用完整安装包。")
    names = {e["file"].casefold() for e in entries}
    if len(names) != len(entries) or "updates/revision.txt" not in names:
        raise UpdateError("更新清单不完整或路径重复。")
    return [(destination(root, e["file"], product, version), e) for e in entries]


def check_original(target: Path, entry: dict) -> None:
    actual = digest(target) if target.exists() else None
    if actual != entry["old"]:
        raise UpdateError(f"本地文件有变动，已保留原件：{entry['file']}")


def reconstruct(archive: zipfile.ZipFile, original: Path, entry: dict, output: Path) -> None:
    check_original(original, entry)
    with output.open("xb") as result:
        for block in entry["blocks"]:
            if isinstance(block, str):
                result.write(archive.read("data/" + block))
            else:
                offset, length = block
                if offset < 0 or not 0 < length <= MAX_OUTPUT:
                    raise UpdateError("增量范围无效。")
                with original.open("rb") as stream:
                    stream.seek(offset)
                    while length:
                        chunk = stream.read(min(1024 * 1024, length))
                        if not chunk:
                            raise UpdateError("增量数据超出原始文件。")
                        result.write(chunk)
                        length -= len(chunk)
            if result.tell() > entry["size"]:
                raise UpdateError("生成文件超出预期大小。")
    if output.stat().st_size != entry["size"] or digest(output) != entry["new"]:
        raise UpdateError(f"生成文件校验失败：{entry['file']}")


def prepare(
    root: Path, product: str, archive: zipfile.ZipFile, temp: Path
) -> list[tuple[Path, dict]]:
    changes = select_plan(root, product, archive)
    total = sum(e["size"] for _, e in changes)
    if total > MAX_OUTPUT or shutil.disk_usage(root).free < 2 * total + 32 * 1024 * 1024:
        raise UpdateError("磁盘剩余空间不足或更新内容过大。")
    for i, (target, entry) in enumerate(changes):
        staged = temp / f"new-{i}"
        reconstruct(archive, target, entry, staged)
        if target.suffix == ".py":
            compile(staged.read_bytes(), entry["file"], "exec", dont_inherit=True)
    return changes


def commit(changes: list[tuple[Path, dict]], temp: Path) -> None:
    # Keep backups on the same volume. Never overwrite an unrelated directory
    # or copy anything from user settings / libraries into the rollback area.
    installed = []
    try:
        for i, (target, entry) in enumerate(changes):
            check_original(target, entry)
            target.parent.mkdir(parents=True, exist_ok=True)
            backup = temp / f"old-{i}"
            if entry["old"] is not None:
                shutil.copyfile(target, backup)
                if digest(backup) != entry["old"]:
                    raise UpdateError("原文件备份校验失败。")
            (temp / f"new-{i}").replace(target)
            installed.append((target, backup))
            if digest(target) != entry["new"]:
                raise UpdateError(f"安装后校验失败：{entry['file']}")
    except BaseException as exc:
        failed = []
        for target, backup in reversed(installed):
            try:
                if backup.exists():
                    backup.replace(target)
                else:
                    target.unlink()
            except OSError:
                failed.append(target)
        if failed:
            raise RestoreError(f"部分文件被占用，请保留备份目录并恢复：{temp}") from exc
        raise UpdateError(f"未完成更新，已恢复原程序。{exc}") from exc


def require_stopped(root: Path, product: str) -> None:
    """Never stop processes here. Old launchers must be exited via their own tray."""
    if sys.platform != "win32":
        return
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.restype = ctypes.c_void_p
    pids = (ctypes.c_ulong * 32768)()
    written = ctypes.c_ulong()
    if not kernel.K32EnumProcesses(
        pids, ctypes.sizeof(pids), ctypes.byref(written)
    ) or written.value >= ctypes.sizeof(pids):
        raise UpdateError("暂时无法确认程序是否已退出。")
    occupied = {
        root / HOSTS[product],
        root / "runtime/python/python.exe",
        root / "runtime/python/pythonw.exe",
    }
    for pid in pids[: written.value // ctypes.sizeof(ctypes.c_ulong)]:
        if pid in (0, os.getpid()):
            continue
        handle = ctypes.c_void_p(kernel.OpenProcess(0x1000, False, pid))
        if not handle:
            continue
        try:
            length = ctypes.c_ulong(32768)
            name = ctypes.create_unicode_buffer(length.value)
            if (
                kernel.QueryFullProcessImageNameW(handle, 0, name, ctypes.byref(length))
                and Path(name.value) in occupied
            ):
                raise UpdateError("程序仍在运行，请等任务结束，在托盘选择“退出并停止”，再试一次。")
        finally:
            kernel.CloseHandle(handle)


@contextmanager
def exclusive(root: Path) -> Iterator[None]:
    # Named mutex lasts only for the install, including error returns.
    if sys.platform != "win32":
        yield
        return
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateMutexW.restype = ctypes.c_void_p
    name = hashlib.sha256(str(root).lower().encode()).hexdigest()
    handle = ctypes.c_void_p(kernel.CreateMutexW(None, False, "Local\\SodaUpdate-" + name))
    exists = ctypes.get_last_error() == ERROR_ALREADY_EXISTS
    try:
        if not handle or exists:
            raise UpdateError("已有更新操作正在进行。")
        yield
    finally:
        if handle:
            kernel.CloseHandle(handle)


def install(root: Path, product: str, patch: Path, expected: str, *, check: bool = False) -> None:
    root = root.resolve(strict=True)
    with exclusive(root), read_patch(patch, expected) as archive:
        if not check:
            require_stopped(root, product)
        temp = Path(tempfile.mkdtemp(prefix=".soda-stage-", dir=None if check else root))
        try:
            changes = prepare(root, product, archive, temp)
            if not check:
                require_stopped(root, product)
                commit(changes, temp)
        except RestoreError:
            raise
        except BaseException:
            shutil.rmtree(temp, ignore_errors=True)
            raise
        shutil.rmtree(temp, ignore_errors=True)


def wait_for_exit(pid: int) -> None:
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.restype = ctypes.c_void_p
    handle = ctypes.c_void_p(kernel.OpenProcess(0x100000, False, pid))
    if handle:
        try:
            if kernel.WaitForSingleObject(handle, 30000) != 0:
                raise UpdateError("启动器仍在运行，更新已取消。")
        finally:
            kernel.CloseHandle(handle)


def log_install_failure(product: str, error: Exception) -> None:
    """The launcher has already closed. Keep a safe marker for the next export."""
    local = os.environ.get("LOCALAPPDATA")
    if not local or product not in HOSTS:
        return
    folder = Path(local) / "Soda Prompt Hub"
    if product == "worker":
        folder /= "Compute Worker"
    folder /= "Logs"
    kind = type(error).__name__
    if isinstance(error, OSError) and error.errno is not None:
        kind += f" Errno {error.errno}"
    if isinstance(error, RestoreError):
        kind += " 部分文件被占用"
    elif str(error).startswith("未完成更新，已恢复原程序"):
        kind += " 已恢复原程序"
    with suppress(OSError):
        folder.mkdir(parents=True, exist_ok=True)
        with (folder / "update.log").open("a", encoding="utf-8") as log:
            log.write(f"[{datetime.now(UTC).isoformat()}] 更新失败 {kind}\n")


def main() -> int:
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--apply", action="store_true")
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--product", choices=HOSTS, required=True)
    parser.add_argument("--patch", type=Path, required=True)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--wait-pid", type=int)
    parser.add_argument("--relaunch", action="store_true")
    parser.add_argument("--bootstrap", action="store_true")
    args = parser.parse_args()
    try:
        if args.wait_pid:
            wait_for_exit(args.wait_pid)
        install(args.root, args.product, args.patch, args.sha256, check=args.check)
        if args.relaunch and args.apply:
            subprocess.Popen([str(args.root / HOSTS[args.product])], cwd=args.root)  # noqa: S603 - fixed executable in verified installation
    except Exception as exc:  # noqa: BLE001 - last chance to report errors from pythonw
        if args.apply:
            log_install_failure(args.product, exc)
        if args.bootstrap:
            Path(__file__).with_name("update-error.txt").write_text(str(exc), encoding="utf-8-sig")
        elif args.check:
            sys.stderr.write(f"{exc}\n")
        else:
            ctypes.windll.user32.MessageBoxW(None, str(exc), "Soda · 更新未完成", 0x30)
        return 1
    finally:
        if (
            args.wait_pid
            and args.patch.parent.resolve() == Path(tempfile.gettempdir()).resolve()
            and args.patch.name.startswith("SodaPatch-")
            and args.patch.suffix == ".zip"
        ):
            args.patch.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
