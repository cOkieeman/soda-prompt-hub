"""Exercise real filesystem links even on Windows hosts without symlink privileges."""

from pathlib import Path


def directory_link(link: Path, target: Path) -> None:
    try:
        link.symlink_to(target, target_is_directory=True)
    except OSError as error:
        if getattr(error, "winerror", None) != 1314:
            raise
        import _winapi  # noqa: PLC0415 - Windows-only fallback for unprivileged CI

        _winapi.CreateJunction(str(target), str(link))
        assert link.is_junction()
        assert link.resolve() == target.resolve()


def linked_file(link: Path, target: Path) -> Path:
    try:
        link.symlink_to(target)
    except OSError as error:
        if getattr(error, "winerror", None) != 1314:
            raise
        directory_link(link.parent / "linked-parent", target.parent)
        child = link.parent / "linked-parent" / target.name
        assert child.resolve() == target.resolve()
        return child
    return link
