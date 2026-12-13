"""Build the Windows recovery index and a private staging asset. Never uploads."""
import argparse
import hashlib
import json
from pathlib import Path
import struct
import zipfile

ROOT = Path(__file__).resolve().parents[2] / "src-tauri"
PROFILE = ROOT / "bundled-engine-profiles/windows-x64"
PUBLIC = "https://github.com/Amix29/Multi-Converter/releases/download/"
SIDE = {
    "ffmpeg": "665f9b32924c3250138503d09df75c280be803a0fc3d8ae8fb2d9c972a061133",
    "ffprobe": "b8faf8c447a10b142dd8124852424094b5c6686cc97a4a297d4440660ca9cd64",
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def source(name):
    if name.startswith("ocr/native-v1/"):
        return PROFILE / "native-system/ocr" / name.removeprefix("ocr/native-v1/")
    if name.startswith("engines/libreoffice/compatible/"):
        return PROFILE / "v3/libreoffice" / name.removeprefix("engines/libreoffice/compatible/")
    if name.startswith("engines/"):
        return ROOT / "bundled-engines" / name.removeprefix("engines/")
    return ROOT / "binaries" / name.replace(".exe", "-x86_64-pc-windows-msvc.exe")


def segment(stream, member, identifier):
    stream.seek(member.header_offset)
    header = stream.read(30)
    if header[:4] != b"PK\x03\x04" or member.compress_type not in (0, 8) or member.flag_bits & 1:
        raise ValueError(member.filename)
    start = member.header_offset + 30 + sum(struct.unpack("<HH", header[26:]))
    return f"{identifier}\t{start}\t{member.compress_size}\t{member.compress_type}"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("inventory", type=Path, help="release build OUT_DIR/installed.tsv")
    parser.add_argument("archives", type=Path, help="directory of original public engine zip files")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    rows = {}
    for row in args.inventory.read_text(encoding="utf-8").splitlines():
        name, size, digest = row.split("\t")
        if ".." in name or ":" in name or "\\" in name or name.startswith("/"):
            raise ValueError(name)
        rows[name] = (int(size), digest)
    packages = {key: (f"engines-v0.1.0-alpha.0/{key}-8.1.1-windows-x64.zip", digest)
                for key, digest in SIDE.items()}
    for engine in json.loads((ROOT / "engines-manifest.json").read_bytes())["engines"]:
        if engine["platform"] == "windows-x64":
            packages[engine["id"]] = (engine["downloadUrl"].removeprefix(PUBLIC), engine["sha256"])
    index = {}
    for key, (url, digest) in packages.items():
        archive = args.archives / url.split("/")[-1]
        if key == "libreoffice" and not archive.exists():
            archive = ROOT / "bundled-engine-archives/windows-x64/libreoffice.zip"
        with archive.open("rb") as stream, zipfile.ZipFile(archive) as z:
            if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                raise ValueError(f"{archive} failed SHA-256")
            for item in z.infolist():
                if key in SIDE:
                    if item.filename != f"bin/{key}-x86_64-pc-windows-msvc.exe":
                        continue
                    name = f"{key}.exe"
                else:
                    name = f"engines/{key}/compatible/{item.filename}"
                if name in rows and item.file_size == rows[name][0] and sha(z.read(item)) == rows[name][1]:
                    index[name] = segment(stream, item, key)
    # Keep build-specific resources out of the public app release and installer cache.
    staging = args.output / "windows-x64.zip"
    missing = sorted(rows.keys() - index.keys())
    with zipfile.ZipFile(staging, "w") as z:
        for name in missing:
            data = source(name).read_bytes()
            if (len(data), sha(data)) != rows[name]:
                raise ValueError(f"Stale inventory for {name}")
            z.writestr(zipfile.ZipInfo(name), data, zipfile.ZIP_DEFLATED, compresslevel=6)
    with staging.open("rb") as stream, zipfile.ZipFile(staging) as z:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
        for item in z.infolist():
            if sha(z.read(item)) != rows[item.filename][1]:
                raise ValueError(item.filename)
            index[item.filename] = segment(stream, item, "profile")
    packages["profile"] = (f"repair-windows-{digest[:24]}/windows-x64.zip", digest)
    # Order is bound to the exact compiled inventory by its digest.
    text = [sha(args.inventory.read_bytes())]
    for key, (url, _) in packages.items():
        text.append(f"@{key}\t{url}")
    text.extend(index[name] for name in rows)
    (args.output / "repair-index.tsv").write_bytes(("\n".join(text) + "\n").encode())
    print(len(index), "indexed files,", len(missing), "in the supplemental profile", digest)


if __name__ == "__main__":
    main()
