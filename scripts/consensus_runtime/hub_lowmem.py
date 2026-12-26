"""Use upstream engine for all inference and fusion, keep one ONNX session alive."""

from __future__ import annotations

import gc
import os
import sys
import time
import traceback
from functools import cached_property
from pathlib import Path
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any

import onnxruntime as ort
from anime_tagger import api, cli
from hub_pixai import sliced

if TYPE_CHECKING:
    from collections.abc import Iterator


def trace(event: str) -> None:
    if os.environ.get("HUB_BENCH_TRACE"):
        with Path(os.environ["HUB_BENCH_TRACE"]).open("a", encoding="utf8") as f:
            print(time.strftime("%H:%M:%S"), event, file=f)


class Sessions:
    def __init__(self, engine: SerialEngine) -> None:
        self.engine = engine

    def __bool__(self) -> bool:
        return bool(self.engine.specs)

    def items(self) -> Iterator[tuple[str, Any]]:
        e = self.engine
        for name, spec in e.specs.items():
            trace("loading " + name)
            view = SimpleNamespace(
                specs={name: spec},
                _model_options=e._model_options,  # noqa: SLF001 - upstream model factory contract
                calibration=e.calibration,
                view_options=e.view_options,
                vocab=e.vocab,
                routers=e.routers,
            )
            model = api.AnimeTaggerEngine.models.func(view)[name]
            model.cpu_max_batch_size = 1
            yield name, model
            trace("inferred " + name)
            model.runtime = None
            del model, view
            gc.collect()


class SerialEngine(api.AnimeTaggerEngine):
    @cached_property
    def models(self) -> Sessions:
        return Sessions(self)

    def tag_batch(self, *args: object, **kw: object) -> list[dict[str, Any]]:
        results = super().tag_batch(*args, **kw)
        for row in results:
            if set(row["models"]) != set(self.specs):
                msg = "Incomplete ensemble"
                raise RuntimeError(msg)
            trace(
                "fused "
                + str(
                    {
                        k: (v["provider"], v["calibrated"], v["logit_source"])
                        for k, v in row["models"].items()
                    }
                )
            )
        return results


def main() -> int | None:

    orig_session = ort.InferenceSession

    def memory_session(path: str | Path | bytes, *a: object, **kw: object) -> ort.InferenceSession:
        if (
            os.getenv("HUB_PIXAI_SPLIT", "1") != "0"
            and isinstance(path, (str, Path))
            and Path(path).name.startswith("model_fp16-")
        ):
            candidate = sliced(Path(path))
            if candidate != Path(path):
                trace("Using PixAI query slices")
            path = str(candidate)
        return orig_session(path, *a, **kw)

    ort.InferenceSession = memory_session
    original = ort.SessionOptions

    def options() -> ort.SessionOptions:
        opts = original()
        opts.enable_cpu_mem_arena = False
        opts.enable_mem_pattern = False
        opts.add_session_config_entry("session.disable_prepacking", "1")
        return opts

    ort.SessionOptions = options
    cli.AnimeTaggerEngine = SerialEngine
    args = sys.argv[1:]
    if args and args[0] == "tag":
        args[1:1] = ["--provider", "cpu", "--threads", "3"]
    try:
        return cli.main(args)
    except Exception:
        trace(traceback.format_exc()[-2500:])
        raise
