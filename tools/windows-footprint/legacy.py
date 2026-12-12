"""Only original Office files absent from the new Windows package can be retired."""
import hashlib
import json
from pathlib import Path
import re
import sys
import zipfile


def build(manifest, destination):
    root = Path(__file__).resolve().parents[2]
    policy = json.loads((root / "tools/engine-profiles/windows-libreoffice-v3.json").read_bytes())
    package = root / "src-tauri/bundled-engine-archives/windows-x64/libreoffice.zip"
    with package.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != policy["sourceArchiveSha256"]:
            raise ValueError("Unexpected legacy Office archive")
    current = set(manifest.read_text(encoding="utf-8").lower().splitlines())
    with zipfile.ZipFile(package) as archive, destination.open("w", encoding="utf-8", newline="\n") as out:
        # These 42 caches were distributed in the signed 1.0.6 NSIS installer
        # (SHA-256 4d33813ea175cf66f15202dfc204328d841b2b8829ba4eab57ba2c8ca406d73a)
        # but are absent from its upstream ZIP. Do not glob local cache folders.
        rows = Path(__file__).with_name("office-1.0.6.tsv").read_text(encoding="utf-8").splitlines()
        if len(rows) != 42:
            raise ValueError("Unexpected Office 1.0.6 inventory")
        for row in rows:
            digest, size, name = row.split("\t")
            if not (re.fullmatch("[a-f0-9]{64}", digest) and size.isdecimal() and
                    re.fullmatch(r"[a-zA-Z0-9_./-]+/__pycache__/[a-zA-Z0-9_]+\.cpython-312\.pyc", name) and
                    not any(part in ("", ".", "..") or part.endswith(".") for part in name.split("/"))):
                raise ValueError("Invalid 1.0.6 cache record")
            if "engines/libreoffice/compatible/" + name.lower() not in current:
                print(row, file=out)
        for entry in archive.infolist():
            name = entry.filename
            if entry.is_dir() or "engines/libreoffice/compatible/" + name.lower() in current:
                continue
            if any(part in ("", ".", "..") or part.endswith((" ", ".")) for part in name.split("/")) or any(
                c in name for c in "\\:\t\r\n"
            ):
                raise ValueError("Invalid legacy package path")
            with archive.open(entry) as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            print(digest, entry.file_size, name, sep="\t", file=out)


if __name__ == "__main__":
    build(Path(sys.argv[1]), Path(sys.argv[2]))
