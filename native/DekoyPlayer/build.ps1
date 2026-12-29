param([switch]$UiTest)
$ErrorActionPreference='Stop'
& "$PSScriptRoot/dependencies.ps1"
$root=Join-Path $PSScriptRoot 'build'
$cxx="$root/llvm/llvm-mingw-20261215-ucrt-x86_64/bin/clang++.exe"
New-Item -ItemType Directory -Force "$root/bin" | Out-Null
$source=if ($UiTest) { 'ui-test.cpp' } else { 'main.cpp' }
$target=if ($UiTest) { 'PlayerUITest.exe' } else { 'DekoyPlayer.exe' }
$subsystem=if ($UiTest) { '-mconsole' } else { '-mwindows' }
& $cxx -std=c++20 -O2 -Wall -Wextra -Werror -DUNICODE -D_UNICODE -municode $subsystem -static -isystem "$root/ort/onnxruntime-win-x64-1.32.0/include" "-I$root/mpv/include" "$PSScriptRoot/$source" "$root/mpv/libmpv.dll.a" -lmmdevapi -lole32 -luuid -ld2d1 -ldwrite -ld3d11 -ld3dcompiler_47 -ldxgi -lcomdlg32 -lgdi32 -lshell32 -o "$root/bin/$target"
if ($LASTEXITCODE -ne 0) { throw 'Native build failed' }
Copy-Item "$root/mpv/libmpv-2.dll","$root/mpv/LICENSE.LGPL" "$root/bin" -Force
Copy-Item "$PSScriptRoot/../../Nunito.ttf","$PSScriptRoot/../../Nunito-OFL.txt" "$root/bin" -Force
Copy-Item "$PSScriptRoot/Anime4K" "$root/bin" -Recurse -Force
& "$PSScriptRoot/copy-vad.ps1" "$root/bin"
Write-Host "Built $root/bin/$target"
