"""Build disposable, deterministic import cases outside the checkout."""
import io
import json
import random
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

from imageio_ffmpeg import get_ffmpeg_exe
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SAMPLES = ROOT / "tests/fixtures/formats"
MB = 1_000_000
TEXT = {"txt", "md", "json", "csv", "html", "xml", "rtf"}
LIMIT = {"documents": 3000, "images": 2000, "audio": 3000, "video": 5000}


def media(out, *args):
    subprocess.run([get_ffmpeg_exe(), "-nostdin", "-v", "error", *args, str(out)],
                   check=True, timeout=180)


def pdf():
    # A full-resolution grayscale raster with a valid cross-reference table.
    raster = random.Random(42).randbytes(3125 * 3200)
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 625 640] /Contents 4 0 R /Resources << /XObject << /Im 5 0 R >> >> >>",
        b"<< /Length 30 >>\nstream\nq 625 0 0 640 0 0 cm /Im Do Q\nendstream",
        b"<< /Type /XObject /Subtype /Image /ColorSpace /DeviceGray /Width 3125 /Height 3200 /BitsPerComponent 8 /Length 10000000 >>\nstream\n"
        + raster + b"\nendstream",
    ]
    doc = io.BytesIO(b"")
    doc.write(b"%PDF-1.4\n")
    offsets = []
    for i, obj in enumerate(objects, 1):
        offsets.append(doc.tell())
        doc.write(f"{i} 0 obj\n".encode() + obj + b"\nendobj\n")
    start = doc.tell()
    doc.write(b"xref\n0 6\n0000000000 65535 f \n")
    for offset in offsets:
        doc.write(f"{offset:010d} 00000 n \n".encode())
    doc.write(f"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode())
    return doc.getvalue()


def large(folder):
    for ext, line in {"txt": b"Import check 123456\n", "md": b"- Sample line\n",
                      "csv": b"1,example,3.14159\n"}.items():
        (folder / f"large.{ext}").write_bytes(line * ((10 * MB - 1) // len(line)))
    (folder / "large.json").write_bytes(b"[" + b'{"value":1},' * 833332 + b"0]")
    (folder / "large.pdf").write_bytes(pdf())
    for ext, member, tag, body in [
        ("docx", "word/document.xml", b"<w:body>", b"<w:p><w:r><w:t>Document text</w:t></w:r></w:p>"),
        ("odt", "content.xml", b"<office:text>", b"<text:p>Document text</text:p>"),
    ]:
        with zipfile.ZipFile(SAMPLES / f"sample.{ext}") as src, zipfile.ZipFile(folder / f"large.{ext}", "w") as dest:
            for name in src.namelist():
                data = src.read(name)
                if name == member:
                    pos = data.index(tag) + len(tag)
                    data = data[:pos] + body * (9_800_000 // len(body)) + data[pos:]
                dest.writestr(name, data)
    rng = random.Random(10)
    for ext, width, opts in [("png", 1800, {}), ("jpg", 3090, {"quality": 92}), ("webp", 1800, {"lossless": True})]:
        img = Image.frombytes("RGB", (width, width), rng.randbytes(width * width * 3))
        img.save(folder / f"large.{ext}", **opts)
    for ext in ["mp4", "mov", "mkv"]:
        media(folder / f"large.{ext}", "-loop", "1", "-i", str(folder / "large.jpg"),
              "-c:v", "copy", "-fs", "985000000")
    for ext in ["mp3", "wav", "flac"]:
        seed = folder / f"seed.{ext}"
        media(seed, "-f", "lavfi", "-i", "anoisesrc=seed=123:sample_rate=48000", "-t", "12", "-ac", "2")
        media(folder / f"large.{ext}", "-stream_loop", "-1", "-i", str(seed),
              "-c:a", "copy", "-fs", "99000000")


def generate(folder):
    folder.mkdir(parents=True)
    formats = json.loads((ROOT / "catalog/formats.json").read_text())["formats"]
    cases = []
    limits = {}
    for fmt in formats:
        key = fmt["id"]
        # The bundled macOS FFmpeg has no AMR codec, so the app offers no AMR target there.
        if key == "amr" and sys.platform == "darwin":
            continue
        limits[key] = 2000 if key in TEXT else LIMIT[fmt["category"]]
        source = SAMPLES / ("sample." + {"mpeg2": "mpg", "tiff": "tif"}.get(key, key))
        for extension in fmt["extensions"]:
            dest = folder / ("sample." + extension)
            if extension in ("aac", "3g2"):
                media(dest, "-i", str(source), "-c", "copy")
            else:
                shutil.copyfile(source, dest)
            cases.append((dest, limits[key], 1))
    for name in ("animated.gif", "mixed.pdf"):
        shutil.copyfile(SAMPLES / name, folder / name)
        cases.append((folder / name, 5000 if name.endswith("gif") else 3000, 1))
    large(folder)
    required = set("txt md csv json pdf docx odt png jpg webp mp4 mov mkv mp3 wav flac".split())
    if {p.suffix[1:] for p in folder.glob("large.*")} != required:
        raise ValueError("Incomplete large-file coverage")
    for dest in sorted(folder.glob("large.*")):
        ext = dest.suffix[1:]
        target = 1000 if ext in ("mov", "mp4", "mkv") else 100 if ext in ("mp3", "wav", "flac") else 10
        if not 0.8 * target * MB <= dest.stat().st_size <= 1.06 * target * MB:
            raise ValueError(f"{dest.name} invalid workload: {dest.stat().st_size}")
        cases.append((dest, limits[ext], 1))
    for count, budget in [(100, 10000), (1000, 30000)]:
        batch = folder / f"batch-{count}"
        (batch / "nested").mkdir(parents=True)
        for i in range(count):
            ext = ("mp4", "wav")[i % 20] if i % 20 < 2 else ("txt", "jpg", "md", "png", "csv")[i % 5]
            shutil.copyfile(SAMPLES / f"sample.{ext}", (batch if i % 2 else batch / "nested") / f"{i}.{ext}")
        cases.append((batch, budget, count))
    data = [dict(name=p.name, count=n, budgetMs=b, size=p.stat().st_size if n == 1 else
                 sum(f.stat().st_size for f in p.rglob("*") if f.is_file())) for p, b, n in cases]
    (folder / "cases.json").write_text(json.dumps(data))
    print(len(formats), "formats,", len(data), "cases")


if __name__ == "__main__":
    generate(Path(sys.argv[1]))
