"""Package the untouched Tauri bundle. No GUI session or Finder automation needed."""
import json
import os
import plistlib
import re
from pathlib import Path
import subprocess
import sys
import tempfile

from dmgbuild import build_dmg
from ds_store import DSStore

ROOT = Path(__file__).resolve().parents[1]
NAME = "Multi-Converter"
APP = NAME + ".app"
ICON = ROOT / "src-tauri/icons/icon.icns"
CONFIG = json.loads((ROOT / "src-tauri/tauri.macos.conf.json").read_text())["bundle"]["macOS"]["dmg"]
SIZE = CONFIG["windowSize"]
POSITIONS = {
    key: (CONFIG[field]["x"], CONFIG[field]["y"])
    for key, field in [(APP, "appPosition"), ("Applications", "applicationFolderPosition")]
}
ICON_SIZE = 176
BOUNDS = ((160, 140), (SIZE["width"], SIZE["height"]))


def build(bundle):
    app = bundle / "macos" / APP
    version = json.loads((ROOT / "package.json").read_text())["version"]
    target = bundle / "dmg" / f"{NAME}_{version}_aarch64.dmg"
    target.parent.mkdir(exist_ok=True)
    subprocess.run(["codesign", "--verify", "--deep", "--strict", app], check=True)
    with tempfile.TemporaryDirectory(prefix="mc-art-") as directory:
        subprocess.run(["swift", ROOT / "scripts/macos-installer.swift", directory], check=True)
        build_dmg(str(target), NAME, settings={
            "files": [str(app)],
            "symlinks": {"Applications": "/Applications"},
            "icon": str(ICON),
            "background": str(Path(directory) / "install.png"),
            "window_rect": BOUNDS,
            "icon_locations": POSITIONS,
            "icon_size": ICON_SIZE,
            "text_size": 15,
            "default_view": "icon-view",
            "show_toolbar": False,
            "show_sidebar": False,
            "show_tab_view": False,
            "show_status_bar": False,
            "show_pathbar": False,
            "format": "UDZO",
        })


def verify(volume):
    if os.readlink(volume / "Applications") != "/Applications":
        raise ValueError("Incorrect Applications shortcut")
    icon = ICON.read_bytes()
    if (volume / ".VolumeIcon.icns").read_bytes() != icon:
        raise ValueError("Incorrect volume icon")
    contents = volume / APP / "Contents"
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    if info.get("CFBundleIconFile") != ICON.name or (contents / "Resources" / ICON.name).read_bytes() != icon:
        raise ValueError("Incorrect application icon")
    metadata = subprocess.check_output(
        ["tiffutil", "-info", volume / ".background.tiff"], stderr=subprocess.STDOUT, text=True
    )
    dimensions = re.findall(r"Image Width: (\d+) Image Length: (\d+)", metadata)
    width, height = BOUNDS[1]
    if dimensions != [(str(width * scale), str(height * scale)) for scale in (1, 2)]:
        raise ValueError("Missing standard or Retina background representation")
    with DSStore.open(str(volume / ".DS_Store"), "r") as store:
        window = store["."]["bwsp"]
        icons = store["."]["icvp"]
        if store["."]["icvl"] != (b"type", b"icnv") or icons["arrangeBy"] != "none":
            raise ValueError("Finder must respect manual icon positions")
        if any(window[key] for key in ("ShowSidebar", "ShowToolbar", "ShowTabView", "ShowStatusBar", "ShowPathbar")):
            raise ValueError("Unexpected Finder controls")
        if window["WindowBounds"] != "{{%d, %d}, {%d, %d}}" % (*BOUNDS[0], *BOUNDS[1]):
            raise ValueError("Incorrect window bounds")
        if icons["iconSize"] != ICON_SIZE or icons["backgroundType"] != 2 or not icons["backgroundImageAlias"]:
            raise ValueError("Incorrect Finder view")
        for item, point in POSITIONS.items():
            if tuple(store[item]["Iloc"]) != point:
                raise ValueError(f"Unexpected position for {item}")


if __name__ == "__main__":
    {"build": build, "verify": verify}[sys.argv[1]](Path(sys.argv[2]).resolve(strict=True))
