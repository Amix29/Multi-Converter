"""Verify every axis and pixel of the paired research-paper fixtures offline."""
import argparse
from copy import deepcopy
from importlib.util import module_from_spec, spec_from_file_location
from itertools import product
import json
from pathlib import Path
import tempfile

import pymupdf as pdf

spec = spec_from_file_location("prepare", Path(__file__).with_name("prepare-ocr-pdf-performance.py"))
prep = module_from_spec(spec)
spec.loader.exec_module(prep)
require = prep.require


def structure(data, recipe):
    require(data["schemaVersion"] == recipe["schemaVersion"] == 1, "Unknown schema")
    require(data["sources"] == recipe["sources"], "Source metadata changed")
    require(data["recipeSha256"] == prep.digest(prep.RECIPE.read_bytes()), "Unpinned input recipe")
    require(data["dpi"] == recipe["dpi"] == 144, "Rasterization scale changed")
    expected = set(product(("short", "long"), (True, False), (True, False)))
    references = {}
    for case in data["cases"]:
        length, text, illustration = case["length"], case["selectable"], case["illustrated"]
        require(type(text) is bool and type(illustration) is bool, "Invalid axis")
        require((length, text, illustration) in expected, "Invalid or duplicate combination")
        expected.remove((length, text, illustration))
        stem = length + ("-illustrated" if illustration else "-plain") + ("-text" if text else "-scan")
        require(case["id"] == stem and case["file"] == stem + ".pdf", "Invalid file name")
        source = data["sources"][case["sourceId"]]
        require(source["illustrated"] is illustration, "Wrong illustration category")
        seq = source[length]
        count = 1 if length == "short" else 10
        require(case["pageCount"] == len(seq) == len(set(seq)) == len(case["pages"]) == count,
                f"Wrong page count in {stem}")
        for page, evidence in enumerate(case["pages"], 1):
            require(evidence["page"] == page and evidence["sourcePage"] == seq[page-1],
                    "Wrong page order")
            require(evidence["alnum"] == (evidence["sourceAlnum"] if text else 0), "Wrong text layer")
            anchors = evidence["anchors"]
            require(len(anchors) == len(set(anchors)) == 3, "Duplicate or missing page anchors")
            require(all(len(s.split()) == 3 for s in anchors), "Expected three-word anchors")
            pair = (length, illustration, page)
            reference = (case["sourceId"], evidence["sourcePage"], anchors,
                         evidence["renderSha256"], evidence["renderSize"])
            require(references.setdefault(pair, reference) == reference, "Unpaired reference")
    require(not expected, "Missing axis combinations")


def negative_controls(data, recipe):
    def rejected(change):
        changed = deepcopy(data)
        change(changed["cases"])
        try:
            structure(changed, recipe)
        except ValueError:
            return
        raise AssertionError("Invalid fixture accepted")

    rejected(lambda cases: cases.pop())
    rejected(lambda cases: cases.append(cases[0]))
    rejected(lambda cases: cases[0].update(file="../wrong.pdf"))
    rejected(lambda cases: cases[0].update(illustrated=not cases[0]["illustrated"]))
    rejected(lambda cases: cases[0]["pages"][0].update(anchors=["same phrase here"]*3))
    rejected(lambda cases: next(c for c in cases if not c["selectable"])["pages"][0].update(alnum=4))
    rejected(lambda cases: next(c for c in cases if c["length"] == "long")["pages"].reverse())
    rejected(lambda cases: cases[0]["pages"][0].update(renderSha256="0"*64))


def verify(folder, runner, recipe, data, tmp):
    originals = {}
    for key, meta in recipe["sources"].items():
        source = prep.acquire(folder, key, meta, False)
        text = prep.inspect(runner, source, tmp)
        with pdf.open(source) as document:
            require(len(document) == len(text) == meta["pageCount"], "Wrong source page count")
            for n in set(meta["short"] + meta["long"]):
                record = prep.describe(document[n-1], text[n-1], n, meta["illustrated"])
                png = prep.render(runner, source, n, data["dpi"], tmp)
                pixels = pdf.Pixmap(png)
                record.update(renderSha256=prep.digest(pixels.samples), renderSize=[pixels.width, pixels.height])
                originals[(key, n)] = (record, text[n-1]["text"])

    for case in data["cases"]:
        source = folder / case["file"]
        require(source.is_file() and not source.is_symlink() and source.stat().st_size == case["bytes"],
                "Missing or unexpected fixture file")
        require(prep.digest(source.read_bytes()) == case["sha256"], "Fixture checksum failed")
        inspection = prep.inspect(runner, source, tmp)
        with pdf.open(source) as document:
            require(len(document) == len(inspection) == case["pageCount"], "Truncated fixture")
            for page, actual, expected in zip(document, inspection, case["pages"], strict=True):
                key = (case["sourceId"], expected["sourcePage"])
                record, original_text = originals[key]
                label = f"{case['id']} page {expected['page']}"
                require(all(expected[k] == v for k, v in record.items()), f"Reference mismatch in {label}")
                require(actual["pageNumber"] == expected["page"], f"Wrong page number in {label}")
                require(actual["alphanumericCharacters"] == expected["alnum"], f"Wrong characters in {label}")
                require(actual["usable"] == case["selectable"], f"PDFium usability changed in {label}")
                require(actual["text"] == (original_text if case["selectable"] else ""),
                        f"Unexpected PDFium text in {label}")
                objects = page.get_bboxlog()
                if case["selectable"]:
                    require(any(k in {"fill-text", "stroke-text"} for k, _ in objects),
                            f"No visible text in {label}")
                    evidence = prep.describe(page, actual, expected["sourcePage"], case["illustrated"])
                    require(all(expected[k] == v for k, v in evidence.items()), f"Layout changed in {label}")
                else:
                    require(not page.get_text() and len(objects) == 1 and objects[0][0] == "fill-image",
                            f"Raster page has extra objects in {label}")
                    require((pdf.Rect(objects[0][1]) & page.rect).get_area() >= 0.999 * page.rect.get_area(),
                            f"Incomplete image in {label}")
                png = prep.render(runner, source, expected["page"], data["dpi"], tmp)
                pixels = pdf.Pixmap(png)
                require([pixels.width, pixels.height] == record["renderSize"]
                        and prep.digest(pixels.samples) == record["renderSha256"],
                        f"Different PDFium rendering in {label}")
        print(case["id"], case["pageCount"], "verified", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pdfium", required=True, type=Path)
    parser.add_argument("--output", type=Path, default=prep.ROOT / ".local-only/ocr-pdf-performance")
    args = parser.parse_args()
    folder = args.output.resolve(strict=True)
    require(folder.is_relative_to(prep.ROOT / ".local-only"), "Expected local-only fixtures")
    recipe = json.loads(prep.RECIPE.read_bytes())
    data = json.loads((folder / "manifest.json").read_bytes())
    structure(data, recipe)
    negative_controls(data, recipe)
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        verify(folder, args.pdfium.resolve(strict=True), recipe, data, Path(temp))
    print("8 negative controls rejected, 8 cases and 44 pages verified against original PDFs")


if __name__ == "__main__":
    main()
