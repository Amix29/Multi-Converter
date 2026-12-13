// CPython ships Windows virtual-environment scripts and installer stubs
// even inside LibreOffice for macOS. Leave all other files to the strict
// platform validator so new, unexpected Windows binaries are still rejected.
export function includeMacOfficeResource(relative) {
  const name = relative.replaceAll("\\", "/");
  const prefix = /^Contents\/Frameworks\/LibreOfficePython\.framework\/Versions\/\d+\.\d+\/lib\/python\d+\.\d+\//;
  if (!prefix.test(name)) return true;
  const leaf = name.replace(prefix, "");
  return !(
    leaf === "venv/scripts/common/Activate.ps1" ||
    leaf === "ctypes/macholib/fetch_macholib.bat" ||
    /^site-packages\/setuptools\/(?:gui|cli)(?:-32|-64|-arm64)?\.exe$/.test(leaf) ||
    /^site-packages\/pip\/_vendor\/distlib\/[tw](?:32|64|64-arm)\.exe$/.test(leaf)
  );
}
