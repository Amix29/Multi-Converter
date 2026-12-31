// Public filenames only. A tag still identifies the exact build in every updater URL.
export function releaseNames(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("Expected an X.Y.Z release version");
  const [major, minor, patch] = version.split(".").map(Number);
  const legacy = major === 0 || (major === 1 && minor === 0 && patch <= 6);
  const prefix = "Multi-Converter_" + (legacy ? version + "_" : "");
  return {
    legacy,
    windows: prefix + (legacy ? "x64-setup.exe" : "windows-x64_setup.exe"),
    macos: prefix + (legacy ? "macos-universal.dmg" : "macos-aarch64.dmg"),
    linux: prefix + "linux-x64.AppImage",
  };
}

// Keep technical assets versioned. Publish latest.json last, after its targets.
export function publicationFiles(version, platform) {
  const names = releaseNames(version);
  if (names.legacy) throw Error("Historical releases must not be republished");
  if (!["windows", "all", "windows-linux", "desktop"].includes(platform)) {
    throw Error("Unsupported release workflow mode");
  }
  const prefix = "Multi-Converter_" + version + "_";
  const files = [names.windows, prefix + "x64-setup.exe.sig", prefix + "x64-setup.exe.sha256"];
  if (platform === "all" || platform === "desktop") {
    const archive = prefix + "macos-aarch64.app.tar.gz";
    files.push(names.macos, archive, archive + ".sig");
  }
  if (platform === "windows-linux" || platform === "desktop") {
    files.push(names.linux, prefix + "linux-x64.AppImage.sig", prefix + "linux-x64.AppImage.sha256");
  }
  return [...files, "latest.json"];
}

if (import.meta.main) {
  const [, , version, platform] = process.argv;
  for (const name of publicationFiles(version, platform)) console.log(name);
}
