# Decode the files produced by test-installed-windows-ocr.mjs with the Windows icon loader.
param([Parameter(Mandatory)][string]$Report)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class NativeIcons {
 [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
 public static extern IntPtr LoadImageW(IntPtr instance,string name,uint type,int x,int y,uint flags);
 [DllImport("user32.dll")]
 public static extern bool DestroyIcon(IntPtr h);
}
"@
$p=Split-Path -Parent (Resolve-Path -LiteralPath $Report)
$tests=foreach($row in (Get-Content -LiteralPath $Report -Raw|ConvertFrom-Json).icons){
 $file=(Resolve-Path "$p/sample-$($row.bitDepth).ico").Path
 foreach($n in $row.sizes) {
  $handle=[NativeIcons]::LoadImageW([IntPtr]::Zero,$file,1,$n,$n,16)
  if($handle -eq [IntPtr]::Zero){throw 'LoadImageW'}
  $icon=[System.Drawing.Icon]::FromHandle($handle)
  try {
   $bmp=$icon.ToBitmap()
   try {
    [ordered]@{bitDepth=$row.bitDepth;size=$n;actual=$bmp.Width;height=$bmp.Height;cornerAlpha=$bmp.GetPixel(0,0).A;centerAlpha=$bmp.GetPixel($bmp.Width/2,$bmp.Height/2).A}
   } finally {$bmp.Dispose()}
  } finally {$icon.Dispose();[void][NativeIcons]::DestroyIcon($handle)}
 }
}
$tests|ConvertTo-Json|Set-Content "$p/windows-icons.json"
$tests|ForEach-Object {[pscustomobject]$_}|Format-Table
if($tests.Count -ne 11 -or ($tests|Where-Object {$_.size -ne $_.actual -or $_.size -ne $_.height -or $_.cornerAlpha -ne 0 -or $_.centerAlpha -ne 255})){throw "Windows decode"}
