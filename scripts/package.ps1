# ============================================================================
#  scripts/package.ps1 — build, test, and package Twitchphobe releases
#
#  Usage:
#    powershell -ExecutionPolicy Bypass -File scripts/package.ps1
#
#  Outputs to dist/ (gitignored):
#    dist/Twitchphobe-<ver>-dragdrop.zip   manifest.json at root (Chromium drag-drop)
#    dist/Twitchphobe-<ver>-unpacked.zip   files under Twitchphobe/ (Load unpacked)
#    dist/Twitchphobe-<ver>.xpi            Firefox Load Temporary Add-on
#    dist/Twitchphobe.user.js              Self-contained userscript copy
#    dist/SHA256SUMS.txt                   SHA-256 checksums for all release assets
# ============================================================================
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$repo = Split-Path $PSScriptRoot -Parent
$dist = Join-Path $repo 'dist'

Write-Host '1/3 Building userscript...'
node (Join-Path $repo 'scripts/build.js')
if ($LASTEXITCODE -ne 0) { throw 'Userscript build failed' }

Write-Host '2/3 Running logic tests...'
node (Join-Path $repo 'scripts/test.js')
if ($LASTEXITCODE -ne 0) { throw 'Tests failed' }

Write-Host '3/3 Packaging release archives...'
New-Item -ItemType Directory -Force -Path $dist | Out-Null

$ver = (Get-Content -Raw (Join-Path $repo 'manifest.json') | ConvertFrom-Json).version
$files = @(
  'manifest.json'
  'README.md'
  'LICENSE'
  'NOTICE'
  'icons/icon128.png'
  'src/vod.js'
  'src/page.js'
)

function New-ReleaseArchive {
  param([string]$Path, [string]$Prefix)
  if (Test-Path $Path) { Remove-Item $Path -Force }
  $zip = [System.IO.Compression.ZipFile]::Open($Path, 'Create')
  try {
    foreach ($rel in $files) {
      $src = Join-Path $repo $rel
      if (-not (Test-Path $src)) { throw "Missing source file: $rel" }
      $entryName = if ($Prefix) { "$Prefix/$rel" } else { $rel }
      $entry = $zip.CreateEntry($entryName, [System.IO.Compression.CompressionLevel]::Optimal)
      $stream = $entry.Open()
      try {
        $bytes = [System.IO.File]::ReadAllBytes($src)
        $stream.Write($bytes, 0, $bytes.Length)
      } finally {
        $stream.Dispose()
      }
    }
  } finally {
    $zip.Dispose()
  }
  $kb = [math]::Round((Get-Item $Path).Length / 1KB, 1)
  Write-Host ("  built {0} ({1} KB)" -f (Split-Path $Path -Leaf), $kb)
}

$dragdrop   = Join-Path $dist "Twitchphobe-$ver-dragdrop.zip"
$unpacked   = Join-Path $dist "Twitchphobe-$ver-unpacked.zip"
$xpi        = Join-Path $dist "Twitchphobe-$ver.xpi"
$userscript = Join-Path $dist 'Twitchphobe.user.js'
$sumsPath   = Join-Path $dist 'SHA256SUMS.txt'

New-ReleaseArchive -Path $dragdrop -Prefix $null
New-ReleaseArchive -Path $unpacked -Prefix 'Twitchphobe'
Copy-Item $dragdrop $xpi -Force
Write-Host ("  built {0} ({1} KB)" -f (Split-Path $xpi -Leaf), ([math]::Round((Get-Item $xpi).Length / 1KB, 1)))

Copy-Item (Join-Path $repo 'userscript/Twitchphobe.user.js') $userscript -Force
Write-Host ("  copied {0} ({1} KB)" -f (Split-Path $userscript -Leaf), ([math]::Round((Get-Item $userscript).Length / 1KB, 1)))

$assets = @($dragdrop, $unpacked, $xpi, $userscript)
$sumLines = foreach ($asset in $assets) {
  $hash = (Get-FileHash -Path $asset -Algorithm SHA256).Hash.ToLowerInvariant()
  "$hash  $(Split-Path $asset -Leaf)"
}
[System.IO.File]::WriteAllText($sumsPath, ($sumLines -join "`n") + "`n", (New-Object System.Text.UTF8Encoding($false)))
Write-Host '  built SHA256SUMS.txt'
