"""Assemble source and notices for the reviewed Windows supplement only. Python 3.11+."""
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tomllib
import zipfile

ROOT = Path(__file__).resolve().parents[2]
PROFILE = "e39d82837da010a79ff4dc55c337e3546b58047647faf77bd02ab1851b9fe72b"
OFFICE = ROOT / "src-tauri/bundled-engine-profiles/windows-x64/v3/libreoffice"
NOTICE = re.compile(r"^(?:readme|copying|licen[sc]|notice|copyright|authors|unlicense|legal)", re.I)
WORKER = "tools/ocr-runtime/native-worker"
PDF = "tools/pdfium-render-wrapper"
RUNTIME = "ocr/native-v1/runtime/windows-x64/"
LO = "engines/libreoffice/compatible/"
SOURCES = ["LICENSE", "vendor/oar-ocr", "vendor/oar-ocr-core", WORKER, PDF,
           "tools/pdfium-windows-x64.lock.json", "tools/engine-profiles", "tools/windows-footprint",
           "scripts/prepare-libreoffice-profile.mjs", "scripts/lib/libreoffice-profile.mjs",
           "scripts/prepare-windows-native-ocr.mjs", "scripts/lib/native-ocr-profile.mjs",
           "scripts/pdfium-wrapper-cargo.mjs", "scripts/package-pdfium-engine.mjs",
           "scripts/lib/pdfium-package.mjs", "src-tauri/windows-native-ocr-profile.json"]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def families(name):
    if name.startswith(LO + "share/registry/res/") and name.endswith(".xcd"):
        return "LibreOffice MPL-2.0 registry source, UI nodes removed"
    if re.fullmatch(LO + r"share/extensions/[^/]+/dictionaries\.xcu", name):
        return "LibreOffice registration source, hyphenation only, see extension notices"
    if name.startswith("ocr/native-v1/models/"):
        if name.endswith(".onnx"):
            return "PaddlePaddle Apache-2.0, modified storage MCOSHF01 byte shuffle, original FP32 unchanged"
        if name.endswith("characters.txt"):
            return "PaddlePaddle Apache-2.0, extracted recognition alphabet with CRLF"
        if name.endswith(".yml"):
            return "PaddlePaddle Apache-2.0, upstream configuration"
    if name.startswith(RUNTIME) and name.endswith(".dll"):
        return "Microsoft ONNX Runtime MIT with bundled third-party notices"
    if name.endswith(".exe"):
        return "Multi-Converter AGPL-3.0-or-later, linked components retain their licenses"
    if "/licenses/" in name:
        return "Attribution or license material, preserved under original terms"
    if name.endswith(".json"):
        return "Multi-Converter metadata AGPL-3.0-or-later"
    raise ValueError(name)


def rust_sources(component, out, included):
    lock = tomllib.loads(git("show", "HEAD:" + component + "/Cargo.lock").decode())
    hashes = {(p["name"], p["version"]): p["checksum"] for p in lock["package"] if "checksum" in p}
    meta = json.loads(subprocess.check_output([
        "cargo", "metadata", "--locked", "--offline", "--format-version", "1",
        "--filter-platform", "x86_64-pc-windows-msvc", "--manifest-path", component + "/Cargo.toml"
    ], cwd=ROOT))
    inventory = []
    for package in meta["packages"]:
        name, version = package["name"], package["version"]
        key = f"{name}-{version}"
        record = {"name": name, "version": version, "license": package["license"]}
        inventory.append(record)
        if not package["source"]:
            require(name in {"multi-converter-pdfium-render", "mc-offline-ocr", "oar-ocr", "oar-ocr-core"}, key)
            continue
        require(package["source"] == "registry+https://github.com/rust-lang/crates.io-index", key)
        digest = hashes[name, version]
        record.update(sha256=digest, source=f"https://static.crates.io/crates/{name}/{key}.crate")
        if digest in included:
            continue
        included.add(digest)
        base = Path(package["manifest_path"]).parent
        crate = base.parents[2] / "cache" / base.parent.name / (key + ".crate")
        data = crate.read_bytes()
        require(sha(data) == digest, key)
        out.writestr("registry/" + crate.name, data)
        texts = [f for f in base.iterdir() if f.is_file() and NOTICE.match(f.name) and not f.name.lower().startswith("readme")]
        extra = ROOT / WORKER / "notices" / key
        if extra.is_dir():
            texts.extend(f for f in extra.iterdir() if f.is_file())
        if not texts:
            require("Apache-2.0" in package["license"] or name == "simd_helpers", key)
        for text in texts:
            out.writestr(f"notices/rust/{key}/{text.name}", text.read_bytes())
    out.writestr(f"notices/{Path(component).name}.json", json.dumps(inventory, indent=2))
    print(component, len(inventory))


def build(archive, dest):
    require(sha(archive.read_bytes()) == PROFILE, "Unreviewed repair archive")
    dest.mkdir(parents=True, exist_ok=True)
    package = dest / "windows-x64-source-and-notices.zip"
    wrapper = json.loads((ROOT / "tools/pdfium-windows-x64.lock.json").read_bytes())["wrapper"]
    worker = json.loads((ROOT / "src-tauri/windows-native-ocr-profile.json").read_bytes())
    for directory, expected in [(WORKER, worker["workerCargoLockSha256"]), (PDF, wrapper["cargoLockSha256"])]:
        require(sha(git("show", f"HEAD:{directory}/Cargo.lock")) == expected, directory)
    with zipfile.ZipFile(archive) as z, zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as out:
        names = z.namelist()
        require(len(names) == len(set(names)) == 736, "Inventory changed")
        listing = []
        root = ROOT / "src-tauri/bundled-engine-profiles/windows-x64/native-system/ocr"
        for name in names:
            data = z.read(name)
            listing.append(dict(path=name, bytes=len(data), sha256=sha(data), terms=families(name)))
            if name.startswith(LO):
                out.writestr("modified-source/" + name, data)
                if name.endswith(".xcu"):
                    folder = OFFICE / Path(name[len(LO):]).parent
                    notices = [f for f in folder.rglob("*") if f.is_file() and NOTICE.match(f.name)]
                    require(notices, folder)
                    for f in notices:
                        out.writestr("notices/office/" + f.relative_to(OFFICE).as_posix(), f.read_bytes())
            elif name.startswith("ocr/native-v1/"):
                require(data == (root / name.removeprefix("ocr/native-v1/")).read_bytes(), name)
            if "/licenses/" in name:
                out.writestr("notices/retained/" + name, data)
            if name.endswith(".exe") and name.startswith("engines/"):
                require(sha(data) == wrapper["binarySha256"], name)
        out.writestr("files.json", json.dumps(listing, indent=2))
        out.writestr("README.md", Path(__file__).with_name("REPAIR-NOTICES.md").read_bytes())
        out.writestr("notices/Apache-2.0.txt", z.read(RUNTIME + "licenses/rust/adler2-2.0.1/LICENSE-APACHE"))
        for n in ["license.txt", "LICENSE.html", "NOTICE", "licenses/THIRD_PARTY_NOTICES.txt"]:
            out.writestr("notices/office/" + n, (OFFICE / n).read_bytes())
        with zipfile.ZipFile(io.BytesIO(git("archive", "--format=zip", "HEAD", "--", *SOURCES))) as snapshot:
            for n in snapshot.namelist():
                if not n.endswith("/"):
                    out.writestr("source/" + n, snapshot.read(n))
        included = set()
        for component in [PDF, WORKER]:
            rust_sources(component, out, included)
    with zipfile.ZipFile(package) as check:
        require(check.testzip() is None and len(check.namelist()) == len(set(check.namelist())), "Source integrity")
    (dest / "SHA256SUMS").write_text(f"{PROFILE}  windows-x64.zip\n{sha(package.read_bytes())}  {package.name}\n",
                                     encoding="ascii", newline="\n")
    print("verified", len(listing), "files,", len(included), "locked dependency sources")


if __name__ == "__main__":
    build(Path(sys.argv[1]), Path(sys.argv[2]))
