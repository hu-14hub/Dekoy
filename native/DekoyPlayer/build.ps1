$ErrorActionPreference='Stop'
& "$PSScriptRoot/dependencies.ps1"
$root=Join-Path $PSScriptRoot 'build'
$cxx="$root/llvm/llvm-mingw-20261215-ucrt-x86_64/bin/clang++.exe"
New-Item -ItemType Directory -Force "$root/bin" | Out-Null
& $cxx -std=c++20 -O2 -Wall -Wextra -Werror -DUNICODE -D_UNICODE -municode -mwindows -static "-I$root/mpv/include" "$PSScriptRoot/main.cpp" "$root/mpv/libmpv.dll.a" -ld3d11 -ldxgi -lcomdlg32 -lgdi32 -lshell32 -o "$root/bin/DekoyPlayer.exe"
if ($LASTEXITCODE -ne 0) { throw 'Native build failed' }
Copy-Item "$root/mpv/libmpv-2.dll","$root/mpv/LICENSE.LGPL" "$root/bin" -Force
Write-Host "Built $root/bin/DekoyPlayer.exe"
