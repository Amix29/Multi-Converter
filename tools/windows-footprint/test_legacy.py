"""Windows integration check for the installer's exact-byte legacy cleanup."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


@unittest.skipUnless(os.name == "nt", "Windows installer helper")
class LegacyCleanup(unittest.TestCase):
    @staticmethod
    def compile_helper(folder, manifest, retired_office=""):
        current = folder / "current"
        current.write_text(manifest, encoding="utf-8")
        legacy = folder / "legacy"
        legacy.write_text(retired_office, encoding="utf-8")
        helper = folder / "helper.exe"
        subprocess.run(
            ["rustc", "--edition", "2021", str(Path(__file__).with_name("compact.rs")), "-o", str(helper)],
            env={**os.environ, "MC_INSTALL_MANIFEST": str(current), "MC_LEGACY_OFFICE": str(legacy)},
            check=True,
        )
        return helper

    def test_ocr_upgrade_retires_only_pinned_obsolete_serde_json_notices(self):
        prefix = Path("ocr/native-v1/runtime/windows-x64")
        rust = prefix / "licenses/rust"
        active = rust / "serde_json-1.0.157"
        retired = rust / "serde_json-1.0.154"
        # Every serde_json release ships these same notices. Read them from the
        # locked crate, so a clean checkout needs no staged OCR files. The helper
        # retires a file only when its bytes match the pinned digests.
        metadata = json.loads(subprocess.run(
            ["cargo", "metadata", "--locked", "--format-version", "1", "--manifest-path",
             "tools/ocr-runtime/native-ensemble/Cargo.toml"],
            check=True, stdout=subprocess.PIPE).stdout)
        source = next(Path(package["manifest_path"]).parent
                      for package in metadata["packages"] if package["name"] == "serde_json")
        notices = {name: (source / name).read_bytes() for name in ("LICENSE-APACHE", "LICENSE-MIT")}
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work)
            root = folder / "Multi-Converter"
            for package in (active, retired, rust / "serde_json-unknown"):
                (root / package).mkdir(parents=True)
                for name, data in notices.items():
                    (root / package / name).write_bytes(data)
            marker = prefix / "runtime-manifest.json"
            (root / marker).write_bytes(b"{}")
            manifest = [marker, *(active / name for name in notices)]
            helper = self.compile_helper(folder, "\n".join(p.as_posix() for p in manifest))
            for _ in range(2):
                subprocess.run([helper, root], check=True, stdout=subprocess.PIPE)
                self.assertFalse((root / retired).exists())
                for package in (active, rust / "serde_json-unknown"):
                    for name, data in notices.items():
                        self.assertEqual((root / package / name).read_bytes(), data)

            # Never discard a custom, same-size edited or cross-linked file.
            (root / retired).mkdir()
            custom = root / retired / "local.txt"
            custom.write_bytes(b"custom")
            edited = root / retired / "LICENSE-APACHE"
            changed = bytes([notices[edited.name][0] ^ 1]) + notices[edited.name][1:]
            edited.write_bytes(changed)
            outside = folder / "outside"
            outside.write_bytes(notices["LICENSE-MIT"])
            os.link(outside, root / retired / "LICENSE-MIT")
            subprocess.run([helper, root], check=True, stdout=subprocess.PIPE)
            self.assertEqual(custom.read_bytes(), b"custom")
            self.assertEqual(edited.read_bytes(), changed)
            self.assertTrue(outside.samefile(root / retired / "LICENSE-MIT"))

    def test_only_unchanged_package_files_are_retired(self):
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work)
            root = folder / "Multi-Converter"
            office = root / "engines/libreoffice/compatible"
            nested = office / "old"
            nested.mkdir(parents=True)
            data = b"original"
            checksum = hashlib.sha256(data).hexdigest()
            for name in ("old/obsolete.dll", "edited.txt", "linked.txt", "custom.txt"):
                (office / name).write_bytes(data)
            (office / "edited.txt").write_bytes(b"modified")
            os.link(office / "linked.txt", folder / "second-link")
            obsolete = "".join(
                f"{checksum}\t{len(data)}\t{name}\n"
                for name in ("old/obsolete.dll", "edited.txt", "linked.txt", "missing.txt")
            )
            helper = self.compile_helper(folder, "", obsolete)
            for _ in range(2):
                subprocess.run([helper, root], check=True, stdout=subprocess.PIPE)
                self.assertFalse(nested.exists())
                self.assertEqual((office / "custom.txt").read_bytes(), data)
                self.assertEqual((office / "edited.txt").read_bytes(), b"modified")
                self.assertEqual((office / "linked.txt").read_bytes(), data)
                self.assertEqual((folder / "second-link").read_bytes(), data)


if __name__ == "__main__":
    unittest.main()
