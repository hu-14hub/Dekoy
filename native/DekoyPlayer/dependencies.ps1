param([switch]$Tests)
$ErrorActionPreference='Stop'
$root=Join-Path $PSScriptRoot 'build'
New-Item -ItemType Directory -Force $root | Out-Null
function Get-PlayerPackage($name,$url,$sha) {
    $dest=Join-Path $root $name
    if (Test-Path "$dest/.ready-$sha") { return }
    $zip="$dest.zip"
    if (!(Test-Path $zip) -or (Get-FileHash $zip).Hash -ne $sha) {
        curl.exe -fLsS --retry 3 -o $zip $url
        if ($LASTEXITCODE -ne 0) { throw "Download failed for $name" }
    }
    if ((Get-FileHash $zip).Hash -ne $sha) { throw "Invalid checksum for $name" }
    New-Item -ItemType Directory -Force $dest | Out-Null
    tar.exe -xf $zip -C $dest
    if ($LASTEXITCODE -ne 0) { throw "Extraction failed for $name" }
    New-Item -ItemType File "$dest/.ready-$sha" | Out-Null
    Write-Host "Verified and extracted $name"
}
Get-PlayerPackage mpv 'https://github.com/mpv-player/mpv/releases/download/v0.42.0/libmpv-v0.42.0-x86_64-w64-mingw32-lgpl.zip' '8e5f77430efc53ef175804ba6618527e3af0448a0dcabf04d3cc72659d1a6fce'
Get-PlayerPackage llvm 'https://github.com/mstorsjo/llvm-mingw/releases/download/20261215/llvm-mingw-20261215-ucrt-x86_64.zip' '3a8a99a53ba23f48e8f9c41214e3170a97aeb1b0b7d9dd2eb4e2c514669a2797'
if ($Tests) {
    Get-PlayerPackage ffmpeg 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip' 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd'
}
