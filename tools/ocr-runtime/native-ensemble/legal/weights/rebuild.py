"""One-time, offline weight preparation. No network or Python runtime in the app."""

import argparse
import hashlib
import json
import math
from pathlib import Path
from urllib.parse import quote
from urllib.request import urlopen

import numpy as np
import onnx

NOTICE = (
    "Multi-Converter modified this PaddleOCR model for distribution. "
    "Selected FP32 weights are stored as FP16 with casts back to FP32. "
    "Original model by PaddlePaddle under Apache-2.0. "
    "See legal/weights/NOTICE.txt and manifest.json for provenance."
)


def prepare(raw, embed_notice):
    model = onnx.load_model_from_string(raw)
    model.ir_version = max(4, model.ir_version)
    graph = model.graph
    arrays = [(t.name, t, False) for t in graph.initializer]
    for node in graph.node:
        if node.op_type == "Constant":
            arrays.extend(
                (node.output[0], attr.t, True)
                for attr in node.attribute
                if attr.type == onnx.AttributeProto.TENSOR
            )
    replacements, constants = set(), set()
    stored, casts = [], []
    for name, tensor, constant in arrays:
        if (
            tensor.data_type != onnx.TensorProto.FLOAT
            or len(tensor.dims) < 2
            or math.prod(tensor.dims) < 256
        ):
            continue
        data = onnx.numpy_helper.to_array(tensor)
        if abs(data).max() > 65504:
            continue
        (constants if constant else replacements).add(name)
        key = name + "_qstorage"
        stored.append(onnx.numpy_helper.from_array(data.astype(np.float16), key))
        casts.append(
            onnx.helper.make_node("Cast", [key], [name], to=onnx.TensorProto.FLOAT)
        )
    initializers = [t for t in graph.initializer if t.name not in replacements]
    nodes = [
        n
        for n in graph.node
        if not (n.op_type == "Constant" and n.output[0] in constants)
    ]
    graph.ClearField("initializer")
    graph.initializer.extend(initializers + stored)
    graph.ClearField("node")
    graph.node.extend(casts + nodes)
    if embed_notice:
        if model.doc_string:
            raise ValueError("Existing upstream model notice")
        model.doc_string = NOTICE
    onnx.checker.check_model(model)
    return model.SerializeToString()


ROOT = Path(__file__).resolve().parent


def verify(data, pin, name):
    if len(data) != pin["bytes"] or hashlib.sha256(data).hexdigest() != pin["sha256"]:
        raise ValueError("Unrecognized input or non-reproducible output: " + str(name))
    return data


def source(target, base, name, pin, download):
    if target.exists():
        return verify(target.read_bytes(), pin, target)
    if not download:
        raise FileNotFoundError(target)
    if not base.startswith(
        ("https://huggingface.co/", "https://raw.githubusercontent.com/")
    ):
        raise ValueError(base)
    url = base + quote(name, safe="/")
    with urlopen(url, timeout=90) as response:
        data = verify(response.read(pin["bytes"] + 1), pin, name)
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("xb") as file:
        file.write(data)
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path, help="directory outside the source tree")
    parser.add_argument(
        "--download", action="store_true", help="fetch missing, pinned inputs"
    )
    parser.add_argument("--output", type=Path, help="new flat model directory")
    parser.add_argument(
        "--marks", type=Path, help="verified result from train_marks.py"
    )
    args = parser.parse_args()
    if bool(args.output) != bool(args.marks):
        parser.error("--output requires --marks and vice versa")
    if args.output and args.output.exists():
        raise FileExistsError(args.output)
    manifest = json.loads((ROOT / "manifest.json").read_bytes())
    training = manifest["sources"]["local"]["training"]
    fonts = json.loads((ROOT / training["lock"]).read_bytes())
    cache = args.cache.resolve()
    for family in fonts["families"]:
        for entry in family["files"]:
            name = family["family"] + "/" + entry["name"]
            source(cache / "fonts" / name, training["base"], name, entry, args.download)
    if args.output:
        marks = verify(
            args.marks.read_bytes(), manifest["resources"]["marks.onnx"], "marks.onnx"
        )
        args.output.mkdir(parents=True, exist_ok=False)
    for name, pin in manifest["resources"].items():
        operation = pin["preparation"]
        if operation == "train-ofl":
            if not args.output:
                continue
            data = marks
        else:
            origin = manifest["sources"][pin["source"]]
            data = source(
                cache / "upstream" / name,
                origin["base"],
                pin["path"],
                pin.get("original", pin),
                args.download,
            )
            if operation == "fp16-storage":
                data = prepare(data, pin["modifiedNotice"])
            elif operation != "verbatim":
                raise ValueError(operation)
        verify(data, pin, name)
        if args.output:
            with (args.output / name).open("xb") as file:
                file.write(data)
        print("Verified", name, flush=True)


if __name__ == "__main__":
    main()
