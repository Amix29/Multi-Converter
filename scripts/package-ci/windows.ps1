$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:GITHUB_REF -ne 'refs/heads/codex/test') { throw 'Disposable CI runner required' }
$dir = Join-Path $env:RUNNER_TEMP 'verified-installer'
$proof = Join-Path $env:RUNNER_TEMP 'proof'
New-Item -ItemType Directory -Force $proof | Out-Null
$install = Join-Path $env:RUNNER_TEMP 'installed-converter'
$exe = Join-Path $install 'multi-converter.exe'
$installer = Get-Item "$dir/Multi-Converter_*_x64-setup.exe"
$payload = Get-Content -LiteralPath "$dir/payload.json" -Raw | ConvertFrom-Json
function Invoke-InstalledPhase([string]$Phase, [string]$Mirror) {
    $params = @($exe, $proof, $Phase)
    if ($Mirror) { $params += $Mirror }
    node scripts/test-installed-windows-lifecycle.mjs @params
    if ($LASTEXITCODE) { throw "Installed $Phase failed" }
}
function Assert-Uninstalled([string]$Phase) {
    $uninstaller = Join-Path $install 'uninstall.exe'
    $process = Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru -WindowStyle Hidden
    if ($process.ExitCode) { throw "Uninstall $Phase failed" }
    for ($i=0; $i -lt 60 -and (Test-Path -LiteralPath $uninstaller); $i++) { Start-Sleep 1 }
    $left = @(Get-ChildItem -LiteralPath $install -Recurse -File -Force -ErrorAction SilentlyContinue)
    if ($left.Count) { throw "Unexpected files after uninstall $Phase : $($left.FullName | Select-Object -First 8)" }
    $keys = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' | Get-ItemProperty
    if ($keys | Where-Object { $_.DisplayName -eq 'Multi-Converter' }) { throw 'Uninstall entry still registered' }
    foreach ($link in @("$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Multi-Converter\*.lnk", "$env:USERPROFILE\Desktop\Multi-Converter.lnk")) {
        if (Test-Path $link) { throw "Orphan shortcut $link" }
    }
    @{phase=$Phase; remainingFiles=$left.Count} | ConvertTo-Json | Set-Content "$proof/uninstall-$Phase.json"
}

# Retire only the unowned test fixtures after the same-version reinstall.
Move-Item -LiteralPath "$install/ocr/runtime/windows-x64/_internal/api-ms-win-core-console-l1-1-0.dll" -Destination "$env:RUNNER_TEMP/fixture.dll"
Move-Item -LiteralPath "$install/ocr/models/legacy.yml" -Destination "$env:RUNNER_TEMP/fixture.yml"
# Their folders came with the fixtures, no installer creates them. This delete
# is not recursive, so any file left by the product still fails here.
foreach ($name in @('runtime/windows-x64/_internal', 'runtime/windows-x64', 'runtime', 'models')) {
    [IO.Directory]::Delete((Join-Path $install "ocr/$name"))
}
Invoke-InstalledPhase offline
$backup = New-Item -ItemType Directory -Path "$env:RUNNER_TEMP/repair-fixtures"
$probe = @('ffprobe.exe','engines/libreoffice/compatible/program/soffice.exe','engines/libvips/compatible/bin/vips.exe','engines/pandoc/compatible/bin/pandoc.exe')
$ensemble = Test-Path Env:MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE
$model = 'ocr/native-v1/models/text-detection/inference.onnx'
if ($ensemble) {
    $descriptor = '.local-only/ocr-ensemble/windows-x64/release.json'
    $expectedProfile = $env:MULTI_CONVERTER_OCR_ENSEMBLE_RELEASE
    if ($expectedProfile -cnotmatch '^[a-f0-9]{64}$' -or
        (Get-FileHash -LiteralPath $descriptor).Hash -ne $expectedProfile -or
        $payload.ocr.sha256 -ne $expectedProfile) { throw 'Wrong OCR release descriptor' }
    $model = 'ocr/ensemble/models/detector.onnx'
    $overlay = Join-Path $env:LOCALAPPDATA 'com.multiconverter.desktop/ocr-ensemble/windows-x64/models/detector.onnx'
    if (Test-Path -LiteralPath $overlay) { throw 'Expected a clean OCR model cache before the repair test' }
}
$other = @('ffmpeg.exe','engines/pdfium/compatible/bin/pdfium.dll',$model)
$hashes = @{}
foreach ($name in $probe + $other) { $hashes[$name] = (Get-FileHash -LiteralPath "$install/$name").Hash }
foreach ($name in $probe) { Move-Item -LiteralPath "$install/$name" -Destination $backup.FullName }
Invoke-InstalledPhase blocked
Invoke-InstalledPhase engines
if ($ensemble) {
    $archive = Join-Path $env:RUNNER_TEMP 'ensemble.zip'
    $uri = (Get-Content -Raw -LiteralPath $descriptor | ConvertFrom-Json).files.'models/detector.onnx'.url
    if ($uri -cnotmatch '^https://github\.com/Amix29/Multi-Converter/releases/download/repair-ocr-([a-f0-9]{64})/ensemble\.zip$') {
        throw 'Invalid ensemble repair URL'
    }
    $expectedArchive = $Matches[1]
} else {
    $archive = "$env:RUNNER_TEMP/windows-x64.zip"
    $uri = 'https://github.com/Amix29/Multi-Converter/releases/download/repair-windows-e39d82837da010a79ff4dc55/windows-x64.zip'
    $expectedArchive = 'e39d82837da010a79ff4dc55c337e3546b58047647faf77bd02ab1851b9fe72b'
}
Invoke-WebRequest -Uri $uri -OutFile $archive
if ((Get-FileHash -LiteralPath $archive).Hash -ne $expectedArchive) { throw 'Invalid OCR archive' }
Move-Item -LiteralPath "$install/$($other[2])" -Destination $backup.FullName
Invoke-InstalledPhase retry $archive
foreach ($name in $other) {
    # The ensemble leaves the packaged model absent and repairs a writable copy.
    $file = if ($ensemble -and $name -eq $model) { $overlay } else { Join-Path $install $name }
    if ((Get-FileHash -LiteralPath $file).Hash -ne $hashes[$name]) { throw "Incorrect pre-damage bytes for $name" }
    $stream = [IO.File]::Open($file, 'Open','ReadWrite','None')
    try {
        $stream.Position = $stream.Length - 1
        $old = $stream.ReadByte()
        $stream.Position--
        $stream.WriteByte($old -bxor 1)
    } finally { $stream.Dispose() }
}
Invoke-InstalledPhase damaged $archive
if ($ensemble) {
    if ((Get-FileHash -LiteralPath $overlay).Hash -ne $hashes[$model]) { throw 'Incorrect repaired OCR overlay' }
    # Restore the original installer inventory before comparing it with the upgrade.
    Move-Item -LiteralPath (Join-Path $backup.FullName 'detector.onnx') -Destination (Join-Path $install $model)
}
foreach ($name in $probe + $other) {
    if ((Get-FileHash -LiteralPath "$install/$name").Hash -ne $hashes[$name]) { throw "Incorrect repair $name" }
}
function Get-InstalledInventory {
    $files = @{}
    foreach ($item in Get-ChildItem -LiteralPath $install -Recurse -File -Force) {
        $key = [IO.Path]::GetRelativePath($install, $item.FullName)
        $files[$key] = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash
    }
    return $files
}
$cleanFiles = Get-InstalledInventory
Assert-Uninstalled clean
$oldSetup = Join-Path $env:RUNNER_TEMP 'Multi-Converter_1.0.6_x64-setup.exe'
Invoke-WebRequest -Uri 'https://github.com/Amix29/Multi-Converter/releases/download/v1.0.6/Multi-Converter_1.0.6_x64-setup.exe' -OutFile $oldSetup
if ((Get-FileHash $oldSetup).Hash -ne '4d33813ea175cf66f15202dfc204328d841b2b8829ba4eab57ba2c8ca406d73a') { throw 'Wrong previous installer' }
$setup = Start-Process -FilePath $oldSetup -ArgumentList @('/S', "/D=$install") -Wait -PassThru -WindowStyle Hidden
if ($setup.ExitCode) { throw '1.0.6 installation failed' }
Invoke-InstalledPhase before
node scripts/package-ci/updater.mjs update $exe $installer.FullName "$dir/package-updater.exe" "$proof/update.json"
if ($LASTEXITCODE) { throw 'Tauri updater failed' }
# Tauri starts a randomly named NSIS process and returns immediately. The
# old uninstaller still exists and OCR is extracted before the document engines.
$target = (Get-Content -Raw package.json | ConvertFrom-Json).version
$finished = $false
for ($i=0; $i -lt 240; $i++) {
    Start-Sleep 2
    $registered = @(Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' |
        Get-ItemProperty | Where-Object { $_.DisplayName -eq 'Multi-Converter' })
    if ($registered.Count -ne 1 -or $registered[0].DisplayVersion -ne $target) { continue }
    $running = Get-CimInstance Win32_Process | Where-Object {
        $_.Name -eq 'mc-footprint.exe' -or
        ($_.CommandLine -match '(?i)\s/UPDATE\b' -and $_.CommandLine.Contains($install))
    }
    if (!$running) { $finished = $true; break }
}
if (!$finished) { throw 'Timed out waiting for NSIS to finish the signed upgrade' }
if ((Get-FileHash $exe).Hash -ne $payload.applicationBinary.sha256) { throw 'Installer did not update executable' }
$upgraded = Get-InstalledInventory
$changed = @($cleanFiles.Keys | Where-Object { $upgraded[$_] -ne $cleanFiles[$_] })
$obsolete = @($upgraded.Keys | Where-Object { !$cleanFiles.ContainsKey($_) })
@{clean=$cleanFiles.Count; upgraded=$upgraded.Count; changed=$changed; obsolete=$obsolete} |
    ConvertTo-Json | Set-Content "$proof/upgrade-inventory.json"
if ($changed.Count -or $obsolete.Count) {
    throw "Upgrade differs from clean installation. Missing/changed $($changed | Select-Object -First 8). Obsolete $($obsolete | Select-Object -First 8)"
}
Invoke-InstalledPhase after
Assert-Uninstalled upgrade

node scripts/package-ci/performance.mjs $proof
if ($LASTEXITCODE) { throw 'Installed verification or recovery exceeded its budget' }
