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

Get-PlayerPackage ort 'https://github.com/microsoft/onnxruntime/releases/download/v1.32.0/onnxruntime-win-x64-1.32.0.zip' 'aaa1d04fcf86bd31e84b90bc0cbde80e632bd0720dcc5d8ba05c4fe45c09d127'
function Get-SileroFile($name,$source,$hash) {
    $target=Join-Path $root $name
    if (!(Test-Path $target) -or (Get-FileHash $target).Hash -ne $hash) {
        curl.exe -fsSL --retry 3 -o $target "https://raw.githubusercontent.com/snakers4/silero-vad/v6.3/$source"
        if ($LASTEXITCODE) { throw "Download failed for $name" }
    }
    if ((Get-FileHash $target).Hash -ne $hash) { throw "Invalid checksum for $name" }
}
Get-SileroFile silero_vad.onnx src/silero_vad/data/silero_vad.onnx F6F4407B41E05E277E7F5CFD9B9AE957B1DFE763C6076A934734C0B448E09B31
Get-SileroFile LICENSE.silero LICENSE 2E63E9A38B6E8FC0C7BC37CE174CACA1862870856C6DAF5697CFB785E925520B
if ($Tests) {
    Get-SileroFile speech-test.wav tests/data/test.wav 89F17D9C94C4B31EB320F424628BCBC920ABADDBEE6E2760FD868BFB1D9A2E47
}
