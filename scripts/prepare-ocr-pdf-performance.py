"""Build local, paired PDF performance fixtures from checksum-pinned arXiv papers."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unicodedata
import urllib.request

import pymupdf as pdf

ROOT = Path(__file__).resolve().parents[1]
RECIPE = ROOT / "tests/fixtures/ocr/pdf-performance/sources.json"


def require(value, message):
    if not value:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def acquire(folder, key, meta, download):
    require(re.fullmatch(r"[a-z0-9-]+", key), "Invalid source ID")
    path = folder / (key + ".pdf")
    if path.exists():
        require(path.is_file() and not path.is_symlink() and path.stat().st_size == meta["bytes"],
                f"Invalid cached size or type for {key}")
        data = path.read_bytes()
    else:
        require(download, f"Missing {key}. Pass --download to fetch the pinned source.")
        url = meta["url"]
        require(re.fullmatch(r"https://arxiv\.org/pdf/\d{4}\.\d{5}v\d+", url), "Expected versioned arXiv URL")
        require(0 < meta["bytes"] <= 32 << 20, "Oversize paper")
        opener = urllib.request.build_opener(NoRedirect)
        with opener.open(url, timeout=60) as response:
            data = response.read(meta["bytes"] + 1)
    require(len(data) == meta["bytes"] and digest(data) == meta["sha256"],
            f"Original paper changed: {key}")
    if not path.exists():
        with path.open("xb") as target:
            target.write(data)
    return path


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def inspect(runner, source, tmp):
    output = tmp / (source.stem + ".json")
    subprocess.run([runner, "--inspect-text", source, output], capture_output=True, check=True, timeout=90)
    result = json.loads(output.read_bytes())
    require(result["pageCount"] == len(result["pages"]), "PDFium page count mismatch")
    return result["pages"]


def render(runner, source, page, dpi, tmp):
    path = tmp / f"{source.stem}-{page}.png"
    subprocess.run([runner, "--render", source, path, "--page", str(page), "--format", "png",
                    "--dpi", str(dpi)], capture_output=True, check=True, timeout=60)
    return path.read_bytes()


def anchors(text):
    # Pick representative phrases from separate parts of the body. Prefer
    # uninterrupted ASCII words well away from formulae and line wrapping.
    phrases = []
    for line in unicodedata.normalize("NFKC", text).splitlines():
        for match in re.finditer(r"\b[A-Za-z]{2,}(?: +[A-Za-z]{2,}){2,}\b", line):
            words = match.group().split()
            for i in range(len(words) - 2):
                phrase = " ".join(words[i:i+3])
                if len(phrase) >= 13 and phrase.casefold() not in phrases:
                    phrases.append(phrase.casefold())
    require(len(phrases) >= 6, "Not enough distinct text anchors")
    buckets = [phrases[j*len(phrases)//3:(j+1)*len(phrases)//3] for j in range(3)]
    return [min(group, key=lambda p: abs(len(p) - 19)) for group in buckets]


def save(document, path):
    data = document.tobytes(no_new_id=True, garbage=3, deflate=True)
    if path.exists():
        require(not path.is_symlink() and path.read_bytes() == data,
                f"Different file already exists: {path.name}. Use a fresh output directory.")
    else:
        with path.open("xb") as target:
            target.write(data)
    return {"file": path.name, "bytes": len(data), "sha256": digest(data)}


def describe(page, prior, source_page, illustrated):
    images = page.get_image_info()
    paths = len(page.get_drawings())
    area = sum((pdf.Rect(im["bbox"]) & page.rect).get_area() for im in images)
    coverage = area / page.rect.get_area()
    require(prior["usable"] and prior["alphanumericCharacters"] >= 300, "Insufficient text")
    if illustrated:
        require(images and coverage >= 0.02 and "Figure" in prior["text"], "Missing illustration")
    else:
        require(not images and not paths and prior["alphanumericCharacters"] >= 2200,
                "Plain page must contain only dense text")
    return {"sourcePage": source_page, "sourceImageObjects": len(images), "sourcePaths": paths,
            "sourceImageAreaRatio": round(coverage, 5), "sourceAlnum": prior["alphanumericCharacters"],
            "anchors": anchors(prior["text"])}


def pair(key, meta, length, original, original_text, folder, runner, dpi, tmp):
    illustrated = meta["illustrated"]
    stem = length + ("-illustrated" if illustrated else "-plain")
    pages = []
    text = folder / (stem + "-text.pdf")
    scan = folder / (stem + "-scan.pdf")
    with pdf.open() as selection:
        for index, n in enumerate(meta[length], 1):
            evidence = describe(original[n-1], original_text[n-1], n, illustrated)
            pages.append(dict(page=index, **evidence))
            selection.insert_pdf(original, from_page=n-1, to_page=n-1,
                                 links=False, annots=False, widgets=False)
        text_info = save(selection, text)
    native = inspect(runner, text, tmp)
    require(len(native) == len(pages), "Incomplete selected PDF")
    with pdf.open() as scanned:
        for evidence, info in zip(pages, native, strict=True):
            page = evidence["page"]
            n = evidence["sourcePage"]
            require(info["usable"] and info["text"] == original_text[n-1]["text"],
                    f"Changed text layer on {stem} p. {page}")
            raster = render(runner, text, page, dpi, tmp)
            pix = pdf.Pixmap(raster)
            evidence["renderSha256"] = digest(pix.samples)
            evidence["renderSize"] = [pix.width, pix.height]
            surface = scanned.new_page(width=pix.width * 72 / dpi, height=pix.height * 72 / dpi)
            image_ref = surface.insert_image(surface.rect, stream=raster, keep_proportion=False)
            # MuPDF creates a random resource name on every insert_image().
            # Replace only the sole resource and drawing command of this new
            # blank page. Never rewrite any objects from the original papers.
            streams = surface.get_contents()
            require(len(streams) == 1, "Expected a single raster drawing command")
            scanned.xref_set_key(surface.xref, "Resources", f"<< /XObject << /Scan {image_ref} 0 R >> >>")
            width, height = surface.rect.width, surface.rect.height
            draw = f"q\n{width:g} 0 0 {height:g} 0 0 cm\n/Scan Do\nQ\n".encode("ascii")
            scanned.update_stream(streams[0], draw)
        scan_info = save(scanned, scan)
    empty = inspect(runner, scan, tmp)
    require(len(empty) == len(pages) and all(not row["text"] and not row["usable"] for row in empty),
            "Rasterized PDF contains selectable text")
    for selectable, file, rows in [(True, text_info, native), (False, scan_info, empty)]:
        yield dict(id=Path(file["file"]).stem, sourceId=key, length=length, selectable=selectable,
                   illustrated=illustrated, pageCount=len(pages), **file,
                   pages=[dict(**e, alnum=row["alphanumericCharacters"]) for e, row in zip(pages, rows, strict=True)])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pdfium", required=True, type=Path, help="Multi-Converter PDFium wrapper")
    parser.add_argument("--output", type=Path, default=ROOT / ".local-only/ocr-pdf-performance")
    parser.add_argument("--download", action="store_true", help="Fetch missing original papers from arXiv")
    args = parser.parse_args()
    folder = args.output.resolve()
    require(folder.is_relative_to(ROOT / ".local-only"), "Store downloaded papers under .local-only")
    folder.mkdir(parents=True, exist_ok=True)
    recipe = json.loads(RECIPE.read_bytes())
    runner = args.pdfium.resolve(strict=True)
    if (folder / "manifest.json").exists():
        # A previous run may already be in use for timings. Verify the
        # receipts, sources and rendered pixels without replacing anything.
        check = Path(__file__).with_name("test-ocr-pdf-fixtures.py")
        subprocess.run([sys.executable, "-B", check, "--output", folder, "--pdfium", runner], check=True)
        return
    manifest = dict(schemaVersion=1, sources=recipe["sources"], dpi=recipe["dpi"],
                    recipeSha256=digest(RECIPE.read_bytes()), pdfiumSha256=digest(runner.read_bytes()),
                    pymupdf=pdf.__version__, cases=[])
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        for key, meta in recipe["sources"].items():
            path = acquire(folder, key, meta, args.download)
            rows = inspect(runner, path, Path(temp))
            with pdf.open(path) as original:
                require(len(rows) == len(original) == meta["pageCount"], "Unexpected source size")
                for length in ("short", "long"):
                    result = pair(key, meta, length, original, rows, folder, runner, recipe["dpi"], Path(temp))
                    manifest["cases"].extend(result)
                    print(key, length, "verified", flush=True)
    output = folder / "manifest.json"
    payload = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode()
    with output.open("xb") as target:
        target.write(payload)
    print("Verified", len(manifest["cases"]), "PDFs")


if __name__ == "__main__":
    main()
