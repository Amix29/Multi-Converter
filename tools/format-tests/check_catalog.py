"""Compare the exported application registry with independently reviewed cases."""

import json
from pathlib import Path

from expectations import ALL, COMPRESSIBLE, targets

CATALOG = Path(__file__).resolve().parents[2] / "catalog/formats.json"


def catalog_routes(host):
    data = json.loads(CATALOG.read_text(encoding="utf-8"))
    formats = {item["id"]: item for item in data["formats"]}
    if formats.keys() != ALL or len(formats) != len(data["formats"]):
        raise ValueError(f"Unreviewed or missing formats: {formats.keys() ^ ALL}")
    result = {}
    for source in sorted(ALL | {"animated-gif", "mixed-pdf"}):
        fmt = {"animated-gif": "gif", "mixed-pdf": "pdf"}.get(source, source)
        item = formats[fmt]
        routes = {}
        for route in [*item["conversions"], item["compression"]]:
            if not route or host not in route["platforms"]:
                continue
            if route["input"] == "animated" and source != "animated-gif":
                continue
            if route["input"] == "static" and source == "animated-gif":
                continue
            target = route["target"]
            if target in routes or not route["engines"]:
                raise ValueError(f"Invalid route {source} -> {target} on {host}")
            routes[target] = route
        expected = targets(source, macos=host == "macos-aarch64")
        if routes.keys() != expected or bool(item["compression"]) != (fmt in COMPRESSIBLE):
            raise ValueError(f"{host} {source} catalog mismatch: {routes.keys() ^ expected}")
        result[source] = routes
    return result


if __name__ == "__main__":
    for platform in ("windows-x64", "macos-aarch64", "linux-x64"):
        cases = catalog_routes(platform)
        print(platform, sum(map(len, cases.values())), "native cases including compression and mixed PDFs")
