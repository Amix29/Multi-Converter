"""Build the common macOS ARM64 and Linux x64 OCR model range archive."""
from pathlib import Path
import hashlib
import json
import struct
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[2]
MODELS = ROOT / "src-tauri/ocr-resources/models"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def build(destination):
    lock = json.loads((ROOT / "src-tauri/ocr-runtime-lock.json").read_bytes())
    original = json.loads((MODELS / "models-lock.json").read_bytes())
    files = original["files"]
    aggregate = hashlib.sha256()
    if original["sources"] != lock["models"] or any(m["license"] != "Apache-2.0" for m in lock["models"]):
        raise ValueError("Unreviewed source")
    destination.mkdir(parents=True, exist_ok=True)
    name = "paddle-fp32.zip"
    target = destination / name
    with zipfile.ZipFile(target, "w") as archive:
        for record in files:
            path = record["path"]
            if ".." in path or path.startswith("/") or ":" in path or "\\" in path:
                raise ValueError(path)
            data = (MODELS / path).read_bytes()
            if len(data) != record["bytes"] or digest(data) != record["sha256"]:
                raise ValueError(path)
            aggregate.update(f"{path}\0{len(data)}\0{digest(data)}\n".encode())
            archive.writestr(zipfile.ZipInfo(path), data, zipfile.ZIP_DEFLATED, compresslevel=6)
        if aggregate.hexdigest() != lock["modelArtifact"]["aggregateSha256"] or len(files) != 21:
            raise ValueError("Unexpected shared model identity")
        archive.writestr(zipfile.ZipInfo("models-lock.json"), (MODELS / "models-lock.json").read_bytes(),
                         zipfile.ZIP_DEFLATED, compresslevel=6)
        license_file = ROOT / "vendor/oar-ocr/LICENSE"
        license_data = license_file.read_bytes()
        if b"Apache License" not in license_data:
            raise ValueError("Missing Apache license")
        archive.writestr(zipfile.ZipInfo("LICENSE"), license_data)
        archive.writestr(zipfile.ZipInfo("NOTICE.txt"),
                         b"PaddlePaddle / PaddleOCR. Five original FP32 inference packages.\n"
                         b"Original bytes retained. See models-lock.json for upstream URLs, licenses and SHA-256.\n"
                         b"Multi-Converter generated the lock and repacked the resources into a range ZIP.\n")
    sha = digest(target.read_bytes())
    index = {"sha256": sha, "entries": []}
    with target.open("rb") as stream, zipfile.ZipFile(target) as archive:
        for member in archive.infolist()[:-2]:
            stream.seek(member.header_offset)
            offset = member.header_offset + 30 + sum(struct.unpack("<HH", stream.read(30)[26:]))
            data = archive.read(member)
            index["entries"].append(dict(path=member.filename, bytes=len(data), sha256=digest(data),
                                         offset=offset, compressed=member.compress_size))
    (destination / "SHA256SUMS").write_bytes(f"{sha}  {name}\n".encode())
    (destination / "model-index.json").write_bytes((json.dumps(index, indent=2) + "\n").encode())
    print(sha, len(index["entries"]))


if __name__ == "__main__":
    build(Path(sys.argv[1]))
