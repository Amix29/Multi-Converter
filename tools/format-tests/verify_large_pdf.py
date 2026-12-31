"""Exercise large multilingual documents through the actual Tauri PDF-to-TXT path and PDFium."""
import argparse
import json
import platform
import sys
import tempfile
import time
from collections import Counter
from hashlib import sha256
from pathlib import Path
from unicodedata import normalize

from run import ROOT, digest, driver
from verify_outputs import require, run

LANGUAGES = ("fr", "en", "es", "de", "pt", "it")
SCRIPT_LANGUAGES = ("ar", "ru", "zh-CN", "ja")
SCRIPT_INPUTS = (("classic", "letter", 0, "scan"), ("classic", "notice", 1, "inline"),
                 ("classic", "memo", 2, "fragment"), ("classic", "book", 3, "scan"),
                 ("design", "concert", 0, "scan"))
DOCUMENTS = {"mixed": 48, "searchable": 120, "scripts": 20}
# Reorder complete lines so each raster page has a distinct expected sequence.
MIXED = {1: ("scan", (0, 1, 2)), 2: ("inline", (1, 2, 0)),
         4: ("fragment", (2, 0, 1)), 7: ("scan", (2, 1, 0))}
SEARCHABLE = {0: (0, 2, 1), 6: (1, 0, 2), 13: (2, 1, 0), 19: (0, 1, 2)}
MIN_BYTES = 20 * 1024 * 1024


def sources(ffmpeg):
    manifest = json.loads((ROOT / "tests/fixtures/ocr/corpus-manifest.json").read_bytes())
    for language in LANGUAGES:
        lookup = {row["blockIndex"]: row for row in manifest["cases"]
                  if row["category"] == "clean" and row["language"] == language}
        require(set(lookup) == {0, 1, 2}, f"missing scan reference for {language}")
        path = ROOT / lookup[0]["input"]
        signature = digest(path)
        require(all(r["sha256"] == signature and r["input"] == lookup[0]["input"]
                    for r in lookup.values()), f"wrong scan checksum for {language}")
        gray = run(ffmpeg, "-v", "error", "-i", path, "-frames:v", "1",
                   "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1")
        require(len(gray) == 2000 * 570, f"wrong dimensions for {language}")
        strips = [gray[y * 2000:(y + 166) * 2000] for y in (36, 202, 368)]
        yield language, strips, [lookup[i]["expected"] for i in range(3)]


def stream(properties, data):
    return b"<< " + properties + b" /Length %d >>\nstream\n" % len(data) + data + b"\nendstream"


def layout(document, language_index, slot):
    if document == "mixed":
        return MIXED.get(slot, ("native", None))
    if slot not in SEARCHABLE:
        return "native", None
    # Include real scans at the very first and last pages of the long document.
    scan = 0 if language_index % 2 == 0 else 19
    return ("scan" if slot == scan else "layered"), SEARCHABLE[slot]


def searchable_layer(lines):
    # PDF text rendering mode 3 is invisible. Its text must be exported once,
    # even when an OCR engine could read the corresponding pixels as well.
    commands = ["BT /F 14 Tf 3 Tr 48 116 Td"]
    for line in lines:
        escaped = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        commands.append(f"({escaped}) Tj 0 -39.84 Td")
    return " ".join(commands) + " ET\n"


def build_pdf(path, scans, document):
    # The file size comes from actual image streams, not filler bytes.
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>", b"",
               b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"]
    kids, expected = [], []
    count = DOCUMENTS[document]
    for idx, (language, strips, lines) in enumerate(scans):
        for slot in range(count // len(LANGUAGES)):
            kind, order = layout(document, idx, slot)
            number = len(kids) + 1
            header = {"scan": "", "layered": "", "fragment": f"Page {number}",
                      "inline": f"Archive {language.upper()} Document {number}",
                      "native": f"Archive {language.upper()} - page {number} - texte original"}[kind]
            commands = f"BT /F 16 Tf 48 174 Td ({header}) Tj ET\n" if header else ""
            xobject = ""
            body = []
            if order is not None:
                content = b"".join(strips[i] for i in order)
                objects.append(stream(b"/Type /XObject /Subtype /Image /ColorSpace /DeviceGray "
                                      b"/Width 2000 /Height 498 /BitsPerComponent 8", content))
                xobject = f"/XObject << /Scan {len(objects)} 0 R >>"
                commands += "q 480 0 0 119.52 0 23 cm /Scan Do Q\n"
                body = [lines[i] for i in order]
                if kind == "layered":
                    commands += searchable_layer(body)
            objects.append(stream(b"", commands.encode("cp1252")))
            objects.append((f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 222] "
                            f"/Resources << /Font << /F 3 0 R >> {xobject} >> "
                            f"/Contents {len(objects)} 0 R >>").encode("ascii"))
            kids.append(f"{len(objects)} 0 R")
            expected.append(dict(number=number, kind=kind, language=language, header=header, image=body))
    return write_pdf(path, objects, kids, expected, count)


def build_script_pdf(path, ffmpeg):
    # The first six languages each need OCR on five pages of the two original
    # documents. Give every additional language the same 3/1/1 split without
    # replacing any of the original pages or changing their test inputs.
    folder = ROOT / "tests/fixtures/ocr/quality"
    manifest = json.loads((folder / "manifest.json").read_bytes())["cases"]
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>", b"",
               b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"]
    kids, expected = [], []
    for language in SCRIPT_LANGUAGES:
        data = json.loads((folder / f"{language}.json").read_bytes())
        for category, layout_name, index, kind in SCRIPT_INPUTS:
            number = len(kids) + 1
            key = f"{language}-{category}-{layout_name}"
            png = folder / "images" / (key + ".png")
            lines = data[category][index]
            require(manifest[key] == dict(image=digest(png), text=sha256("\n".join(lines).encode()).hexdigest()),
                    f"unverified image or text for {key}")
            pixels = run(ffmpeg, "-v", "error", "-i", png, "-frames:v", "1",
                         "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1")
            height = 540 if category == "design" else 320
            require(len(pixels) == 1080 * height * 3, f"invalid raster for {key}")
            objects.append(stream(b"/Type /XObject /Subtype /Image /ColorSpace /DeviceRGB "
                                  b"/Width 1080 /Height %d /BitsPerComponent 8" % height, pixels))
            image_id = len(objects)
            # One source pixel per pixel at 300 DPI. Only headings are
            # selectable. No Unicode font or hidden answer layer is needed.
            header = {"scan": "", "fragment": f"Page {number}",
                      "inline": f"Archive {language.upper()} Document {number}"}[kind]
            h = height * 72 / 300
            page_h = h + (48 if header else 0)
            commands = f"q 259.2 0 0 {h:g} 0 0 cm /Scan Do Q\n"
            if header:
                commands += f"BT /F 11 Tf 14 {h + 18:g} Td ({header}) Tj ET\n"
            objects.append(stream(b"", commands.encode("ascii")))
            objects.append((f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 259.2 {page_h:g}] "
                            f"/Resources << /Font << /F 3 0 R >> /XObject << /Scan {image_id} 0 R >> >> "
                            f"/Contents {len(objects)} 0 R >>").encode("ascii"))
            kids.append(f"{len(objects)} 0 R")
            expected.append(dict(number=number, kind=kind, language=language, header=header, image=lines))
    return write_pdf(path, objects, kids, expected, DOCUMENTS["scripts"])


def write_pdf(path, objects, kids, expected, count):
    objects[1] = f"<< /Type /Pages /Count {len(kids)} /Kids [{' '.join(kids)}] >>".encode("ascii")
    offsets = []
    with path.open("wb") as file:
        file.write(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")
        for idx, obj in enumerate(objects, 1):
            offsets.append(file.tell())
            file.write(f"{idx} 0 obj\n".encode("ascii") + obj + b"\nendobj\n")
        end = file.tell()
        file.write(f"xref\n0 {len(objects)+1}\n0000000000 65535 f \n".encode("ascii"))
        for offset in offsets:
            file.write(f"{offset:010d} 00000 n \n".encode("ascii"))
        file.write(f"trailer\n<< /Size {len(objects)+1} /Root 1 0 R >>\nstartxref\n{end}\n%%EOF\n".encode("ascii"))
    require(path.stat().st_size >= MIN_BYTES and len(expected) == count, "incomplete large PDF")
    require(len({expected_text(p) for p in expected}) == count, "duplicate page references")
    return expected


def expected_text(page):
    return "\n".join(([page["header"]] if page["header"] else []) + page["image"])


def inspect(pdfium, path, refs):
    output = path.with_suffix(".json")
    run(pdfium, "--inspect-text", path, output)
    data = json.loads(output.read_bytes())
    require(data["pageCount"] == len(data["pages"]) == len(refs), "wrong PDFium page count")
    for p, ref in zip(data["pages"], refs, strict=True):
        text = expected_text(ref) if ref["kind"] == "layered" else ref["header"]
        require(p["pageNumber"] == ref["number"] and p["text"].strip().replace("\r\n", "\n") == text,
                f"unexpected native text on page {ref['number']}")
        require(p["usable"] == (ref["kind"] in {"native", "inline", "layered"}),
                f"fixture no longer exercises both text-layer thresholds on page {ref['number']}")


def score(text, refs):
    actual = text.replace("\r\n", "\n").replace("\r", "\n").split("\f")
    results = []
    for index, page in enumerate(refs):
        want = normalize("NFC", expected_text(page))
        got = normalize("NFC", actual[index]) if index < len(actual) else None
        row = dict(number=page["number"], language=page["language"], kind=page["kind"], exact=want == got)
        if not row["exact"]:
            row.update(expected=want, actual=got, missingRaster=bool(page["image"]) and got == page["header"])
        results.append(row)
    exact = sum(r["exact"] for r in results)
    stats = {}
    for group in ("kind", "language"):
        stats[group] = {}
        for row in results:
            bucket = stats[group].setdefault(row[group], dict(required=0, exact=0))
            bucket["required"] += 1
            bucket["exact"] += int(row["exact"])
    return dict(pages=results, exact=exact, actualCount=len(actual), stats=stats,
                passed=exact == len(actual) == len(refs) and bool(refs))


def controls():
    coverage = {
        "mixed": {"native": 4, "scan": 2, "fragment": 1, "inline": 1},
        "searchable": {"native": 16, "scan": 1, "layered": 3},
    }
    require(len(SCRIPT_LANGUAGES) * len(SCRIPT_INPUTS) == DOCUMENTS["scripts"], "missing script pages")
    require(Counter(row[3] for row in SCRIPT_INPUTS) == {"scan": 3, "fragment": 1, "inline": 1},
            "script document must exercise the same five recognition paths per language")
    languages = set(LANGUAGES + SCRIPT_LANGUAGES)
    require(len(languages) == 10 and languages == {p.stem for p in (ROOT / "src/i18n").glob("*.json")},
            "all interface languages need PDF recognition coverage")
    for name in coverage:
        count = DOCUMENTS[name]
        for index, language in enumerate(LANGUAGES):
            entries = [layout(name, index, slot) for slot in range(count // len(LANGUAGES))]
            require(Counter(kind for kind, _ in entries) == coverage[name], f"{name}: coverage lost for {language}")
            for kind, order in entries:
                require(order is None if kind == "native" else sorted(order) == [0, 1, 2],
                        f"{name}: incomplete scan for {language}")
    require(layout("searchable", 0, 0)[0] == layout("searchable", 5, 19)[0] == "scan", "missing boundary scans")
    refs = [dict(number=1, language="fr", kind="inline", header="Page numéro un", image=["Été  ici !"]),
            dict(number=2, language="es", kind="layered", header="", image=["¡Hola!", "Otra línea."])]
    a, b = map(expected_text, refs)
    text = a + "\f" + b
    require(score(normalize("NFD", text.replace("\n", "\r\n")), refs)["passed"], "NFC/CRLF mismatch")
    for problem, mutated in {
        "lost page": a, "merged pages": a + "\n" + b, "swapped": b + "\f" + a,
        "extra page": text + "\f", "repeated page": a + "\f" + a,
        "missing raster": refs[0]["header"] + "\f" + b,
        "double OCR": text + "\n" + b, "space": text.replace("  ", " "),
        "accent": text.replace("É", "E"), "punctuation": text.replace("¡", ""),
        "case": text.replace("Hola", "hola"), "trailing space": text + " ",
    }.items():
        require(not score(mutated, refs)["passed"], f"undetected {problem}")


def exercise(root, call, tools, scans, document, report):
    source = root / f"Dossier multilingue {document}.pdf"
    refs = (build_script_pdf(source, tools["ffmpeg"]) if document == "scripts"
            else build_pdf(source, scans, document))
    signature = digest(source)
    report.update(inputBytes=source.stat().st_size, sha256=signature)
    inspect(tools["pdfium"], source, refs)
    description = call("describe", input=str(source))
    require(description["sourceFormat"] == "pdf" and any(t["format"] == "txt" and t["engineAvailable"]
            for t in description["targets"]), "PDF to TXT is not available")
    job = dict(id="large-pdf-" + document, inputPath=str(source), targetFormat="txt",
               outputDir=str(root), operation="convert", qualityProfile="balanced")
    try:
        result = call("convert", job=job)
    finally:
        require(digest(source) == signature, "input changed during conversion")
    output = Path(result["outputPath"]).resolve(strict=True)
    require(output.parent == root / job["id"] and output.suffix == ".txt", "wrong output destination")
    require(result["inputBytes"] == report["inputBytes"] and result["outputBytes"] == output.stat().st_size > 0,
            "native conversion byte counts disagree")
    report.update(score(output.read_bytes().decode("utf-8-sig"), refs))
    report["engine"] = result["engine"]
    print(f"{document}: {report['exact']}/{len(refs)} exact pages, {report['actualCount']} exported", flush=True)
    for row in report["pages"]:
        if not row["exact"]:
            print(f"  page {row['number']} ({row['language']}, {row['kind']}): "
                  + ("image text missing" if row["missingRaster"] else "text mismatch"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true", help="check the scorer without native engines")
    args = parser.parse_args()
    controls()
    if args.self_test:
        print("PDF scoring controls passed")
        return
    host = {"win32": "windows-x64", "darwin": "macos-aarch64", "linux": "linux-x64"}[sys.platform]
    require(platform.machine().lower() in (("arm64", "aarch64") if sys.platform == "darwin" else ("amd64", "x86_64")),
            "unexpected host architecture")
    destination = ROOT / "test-results/ocr-large-pdf" / f"{host}.json"
    destination.parent.mkdir(exist_ok=True, parents=True)
    report = dict(platform=host, required=sum(DOCUMENTS.values()), passed=False, documents={})
    start = time.monotonic()
    try:
        with tempfile.TemporaryDirectory(prefix="mc-large-pdf-") as tmp, driver() as call:
            tools = call("pdfTools")
            scans = list(sources(tools["ffmpeg"]))
            for name, count in DOCUMENTS.items():
                entry = dict(required=count, passed=False)
                report["documents"][name] = entry
                exercise(Path(tmp).resolve(), call, tools, scans, name, entry)
            report["passed"] = all(d["passed"] for d in report["documents"].values())
    except Exception as error:
        report.update(passed=False, failure=type(error).__name__)
        raise
    finally:
        report["seconds"] = round(time.monotonic() - start, 2)
        destination.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(destination)
    if not report["passed"]:
        sys.exit("Large PDF text or page boundaries differ, see per-page evidence")


if __name__ == "__main__":
    main()
