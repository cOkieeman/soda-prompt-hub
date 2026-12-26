"""Split global query rows only on the verified PixAI v1 FP16 logits graph.

Keep K and V whole so every softmax sees every key. Reference raw tensors by
offset into the original ONNX protobuf instead of copying its gigabyte of weights.
"""

import hashlib
import mmap
import tempfile
from collections.abc import Iterator
from pathlib import Path

import onnx
from onnx import TensorProto, helper

VARINT_END = 128
LENGTH_DELIMITED = 2
GRAPH = 7
INITIALIZER = 5
MIN_EXTERNAL = 65536
RAW_DATA = 9
SOURCE = "8713bb66bdbcf261153cd0fa16c2a2e51df9ab77f4f0e8476ffd7b09554229c6"
RESULT = "8849ac9585a4add541c65eae4f3d16b1973da27b19ac9ceb3210949fb624bc48"


def digest(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def fields(b: mmap.mmap, pos: int, end: int) -> Iterator[tuple[int, int, int, int]]:
    def read() -> int:
        nonlocal pos
        v = i = 0
        while True:
            c = b[pos]
            pos += 1
            v |= (c & 127) << i
            if c < VARINT_END:
                return v
            i += 7

    while pos < end:
        start = pos
        key = read()
        w = key & 7
        at = pos
        if w == 0:
            read()
        elif w == LENGTH_DELIMITED:
            n = read()
            at = pos
            pos += n
        else:
            pos += {1: 8, 5: 4}[w]
        yield key >> 3, start, at, pos


def parse(model: Path) -> onnx.ModelProto:
    with model.open("rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as b:
        proto = onnx.ModelProto()
        for k, s, a, e in fields(b, 0, len(b)):
            if k != GRAPH:
                proto.MergeFromString(b[s:e])
                continue
            graph = proto.graph
            for j, i, offset, r in fields(b, a, e):
                if j != INITIALIZER or r - offset < MIN_EXTERNAL:
                    graph.MergeFromString(b[i:r])
                    continue
                t = graph.initializer.add()
                for h, ts, ta, te in fields(b, offset, r):
                    if h != RAW_DATA:
                        t.MergeFromString(b[ts:te])
                        continue
                    for key, val in [
                        ("location", model.name),
                        ("offset", str(ta)),
                        ("length", str(te - ta)),
                    ]:
                        t.external_data.add(key=key, value=val)
                    t.data_location = TensorProto.EXTERNAL
        return proto


def sliced(model: Path) -> Path:
    if digest(model) != SOURCE:
        return model
    dst = model.with_name(model.stem + "-hub-row16.onnx")
    if dst.exists() and digest(dst) == RESULT:
        return dst
    m = parse(model)
    g = m.graph
    nodes = list(g.node)
    del g.node[:]
    j = 0
    while j < len(nodes):
        n = nodes[j]
        if (
            n.name.endswith("/attn/MatMul")
            and n.op_type == "MatMul"
            and int(n.name.split(".")[1].split("/")[0]) in (7, 15, 23, 31)
        ):
            sm, out = nodes[j + 1 : j + 3]
            if not (
                sm.op_type == "Softmax"
                and sm.attribute[0].i == -1
                and out.op_type == "MatMul"
                and sm.input[0] == n.output[0]
                and out.input[0] == sm.output[0]
            ):
                msg = "Unexpected attention layout"
                raise ValueError(msg)
            base = n.name + "_row"
            q = [base + str(k) for k in range(16)]

            def node(op: str, ins: list[str], outs: list[str], **kw: int) -> None:
                g.node.append(helper.make_node(op, ins, outs, name=outs[0] + "__op", **kw))

            node("Split", [n.input[0]], q, axis=-2)
            for z in q:
                node("MatMul", [z, n.input[1]], [z + "M"])
                node("Softmax", [z + "M"], [z + "S"], axis=-1)
                node("MatMul", [z + "S", out.input[1]], [z + "V"])
            node("Concat", [z + "V" for z in q], [out.output[0]], axis=-2)
            j += 3
        else:
            g.node.append(n)
            j += 1
    with tempfile.NamedTemporaryFile(dir=model.parent, suffix=".onnx", delete=False) as f:
        tmp = Path(f.name)
    try:
        tmp.write_bytes(m.SerializeToString())
        if digest(tmp) != RESULT:
            msg = "Unexpected split graph"
            raise ValueError(msg)
        onnx.checker.check_model(str(tmp))
        tmp.replace(dst)
    finally:
        tmp.unlink(missing_ok=True)
    return dst
