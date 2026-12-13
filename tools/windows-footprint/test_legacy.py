"""Windows integration check for the installer's exact-byte legacy cleanup."""
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


@unittest.skipUnless(os.name == "nt", "Windows installer helper")
class LegacyCleanup(unittest.TestCase):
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
            current = folder / "current"
            current.write_bytes(b"")
            legacy = folder / "legacy"
            legacy.write_text("".join(
                f"{checksum}\t{len(data)}\t{name}\n"
                for name in ("old/obsolete.dll", "edited.txt", "linked.txt", "missing.txt")
            ), encoding="utf-8")
            helper = folder / "helper.exe"
            subprocess.run(
                ["rustc", "--edition", "2021", str(Path(__file__).with_name("compact.rs")), "-o", str(helper)],
                env={**os.environ, "MC_INSTALL_MANIFEST": str(current), "MC_LEGACY_OFFICE": str(legacy)},
                check=True,
            )
            for _ in range(2):
                subprocess.run([helper, root], check=True, stdout=subprocess.PIPE)
                self.assertFalse(nested.exists())
                self.assertEqual((office / "custom.txt").read_bytes(), data)
                self.assertEqual((office / "edited.txt").read_bytes(), b"modified")
                self.assertEqual((office / "linked.txt").read_bytes(), data)
                self.assertEqual((folder / "second-link").read_bytes(), data)


if __name__ == "__main__":
    unittest.main()
