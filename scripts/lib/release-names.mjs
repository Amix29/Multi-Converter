// Public filenames only. A tag still identifies the exact build in every updater URL.
// Each extension already identifies its system, so the names carry only the processor.
export function releaseNames(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("Expected an X.Y.Z release version");
  const [major, minor, patch] = version.split(".").map(Number);
  const legacy = major === 0 || (major === 1 && minor === 0 && patch <= 6);
  const versioned = "Multi-Converter_" + version + "_";
  const windowsBuild = versioned + "x64-setup.exe";
  const macosBuild = versioned + (legacy ? "macos-universal" : "aarch64");
  const linuxBuild = versioned + (legacy ? "linux-x64" : "x86_64") + ".AppImage";
  return {
    legacy,
    windows: legacy ? windowsBuild : "Multi-Converter_x64-setup.exe",
    macos: legacy ? macosBuild + ".dmg" : "Multi-Converter_aarch64.dmg",
    linux: legacy ? linuxBuild : "Multi-Converter_x86_64.AppImage",
    // Private builds and technical assets keep their version.
    windowsBuild,
    macosBuild: macosBuild + ".dmg",
    macosUpdater: macosBuild + ".app.tar.gz",
    linuxBuild,
  };
}

// Keep technical assets versioned. Publish latest.json last, after its targets.
export function publicationFiles(version, platform) {
  const names = releaseNames(version);
  if (names.legacy) throw Error("Historical releases must not be republished");
  if (!["windows", "all", "windows-linux", "desktop"].includes(platform)) {
    throw Error("Unsupported release workflow mode");
  }
  const files = [names.windows, names.windowsBuild + ".sig", names.windowsBuild + ".sha256"];
  if (platform === "all" || platform === "desktop") {
    files.push(names.macos, names.macosUpdater, names.macosUpdater + ".sig");
  }
  if (platform === "windows-linux" || platform === "desktop") {
    files.push(names.linux, names.linuxBuild + ".sig", names.linuxBuild + ".sha256");
  }
  return [...files, "latest.json"];
}

if (import.meta.main) {
  const [, , version, platform] = process.argv;
  for (const name of publicationFiles(version, platform)) console.log(name);
}
