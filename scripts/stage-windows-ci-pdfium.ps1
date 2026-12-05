$ErrorActionPreference = 'Stop'
$bundle = Join-Path $env:RUNNER_TEMP 'locked-pdfium-source'
$name = 'Multi-Converter_1.0.7_x64-setup.exe'
$installer = Join-Path $bundle $name
$receipt = Get-Content -LiteralPath (Join-Path $bundle 'payload.json') -Raw | ConvertFrom-Json
if ((Get-FileHash -LiteralPath $installer).Hash -ne $receipt.installerSha256) {
    throw 'The downloaded installer differs from the verified receipt'
}

$extract = Join-Path $env:RUNNER_TEMP 'locked-pdfium-extracted'
$sevenZip = Join-Path $env:ProgramFiles '7-Zip/7z.exe'
& $sevenZip x $installer 'engines/pdfium/compatible/*' "-o$extract" -y
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$source = Join-Path $extract 'engines/pdfium/compatible'
$lock = Get-Content tools/pdfium-windows-x64.lock.json -Raw | ConvertFrom-Json
foreach ($file in @(
    @{ Path = $lock.wrapper.binaryPath; Hash = $lock.wrapper.binarySha256 },
    @{ Path = $lock.upstream.libraryPath; Hash = $lock.upstream.librarySha256 }
)) {
    if ((Get-FileHash -LiteralPath (Join-Path $source $file.Path)).Hash -ne $file.Hash) {
        throw "PDFium asset does not match the repository lock: $($file.Path)"
    }
}
$destination = 'src-tauri/bundled-engines/pdfium/compatible'
New-Item -ItemType Directory -Force $destination | Out-Null
Copy-Item -Path (Join-Path $source '*') -Destination $destination -Recurse -Force
"MULTI_CONVERTER_CI_STAGED_PDFIUM=1" >> $env:GITHUB_ENV
