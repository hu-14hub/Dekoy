param([switch]$ShellOnly,[string]$DistributionDir)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../..").Path
$player="$root/native/DekoyPlayer"
if ($ShellOnly) { & "$player/dependencies.ps1" } else { & "$player/build.ps1" }
$tools="$player/build/llvm/llvm-mingw-20261215-ucrt-x86_64/bin"
$sdk="$player/build/webview2"
$version="1.0.4402.50"
$hash="CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B"
$pkg="$sdk/sdk.zip"
New-Item -ItemType Directory -Force $sdk | Out-Null
if (!(Test-Path $pkg) -or (Get-FileHash $pkg).Hash -ne $hash) {
    curl.exe -fsSL --retry 3 "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -o $pkg
    if ($LASTEXITCODE) { throw 'Cannot download the WebView2 SDK' }
}
if ((Get-FileHash $pkg).Hash -ne $hash) { throw 'Invalid WebView2 SDK checksum' }
tar.exe -xf $pkg -C $sdk
if ($LASTEXITCODE) { throw 'Cannot unpack the WebView2 SDK' }
$native="$sdk/build/native"
& "$PSScriptRoot/icon.ps1" "$sdk/dekoy.ico"
'101 ICON "dekoy.ico"' | Set-Content -Encoding ascii "$sdk/desktop.rc"
& "$tools/windres.exe" -I $sdk "$sdk/desktop.rc" -O coff -o "$sdk/desktop.res"
if ($LASTEXITCODE) { throw 'Desktop icon build failed' }
# The upstream GNU import archive contains full objects. LLD needs short COFF
# imports for delay loading, generated from the verified runtime's API exports.
$exports=& "$tools/llvm-readobj.exe" --coff-exports "$player/build/mpv/libmpv-2.dll" |
    ForEach-Object { if ($_ -match '^  Name: (mpv_[a-z0-9_]+)$') { $Matches[1] } }
if ($LASTEXITCODE -or !$exports) { throw 'Cannot read libmpv exports' }
@('LIBRARY libmpv-2.dll','EXPORTS') + $exports | Set-Content -Encoding ascii "$sdk/mpv.def"
& "$tools/dlltool.exe" -m i386:x86-64 -d "$sdk/mpv.def" -l "$sdk/mpv.lib"
if ($LASTEXITCODE) { throw 'Cannot build delay imports' }
$flags=@()
if ($DistributionDir) {
    $flags=@('-DDEKOY_PACKAGED')
    $root=(Resolve-Path $DistributionDir).Path
}
& "$tools/clang++.exe" @flags -std=c++20 -O2 -Wall -Wextra -Werror -municode -mwindows -static -DUNICODE -D_UNICODE -fms-extensions -DDEKOY_EMBEDDED -isystem "$player/build/ort/onnxruntime-win-x64-1.32.0/include" "-I$player/build/mpv/include" "$player/main.cpp" "$sdk/mpv.lib" "-Wl,--delayload=libmpv-2.dll" -ldelayimp -lmmdevapi -ld2d1 -ldwrite -ld3d11 -ld3dcompiler_47 -ldxgi -lcomdlg32 -lgdi32 -isystem "$native/include" "$PSScriptRoot/main.cpp" "$native/x64/WebView2Loader.dll.lib" "$sdk/desktop.res" -ldwmapi -lole32 -lshell32 -luuid -o "$root/DEKOY.exe"
if ($LASTEXITCODE) { throw 'Desktop build failed' }
Copy-Item "$native/x64/WebView2Loader.dll" "$root/WebView2Loader.dll" -Force
Copy-Item "$sdk/LICENSE.txt" "$root/WebView2Loader.LICENSE.txt" -Force
Copy-Item "$player/build/mpv/libmpv-2.dll","$player/build/mpv/LICENSE.LGPL" $root -Force
& "$player/copy-vad.ps1" $root
Write-Host "Built $root/DEKOY.exe"
