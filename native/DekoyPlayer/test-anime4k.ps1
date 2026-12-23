param([string]$Sample)
$ErrorActionPreference='Stop'
& "$PSScriptRoot/dependencies.ps1" -Tests
$root=Join-Path $PSScriptRoot 'build'
$ffmpeg="$root/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe"
$still="$root/anime4k-static.mp4"
# Identical frames avoid false differences from startup and presentation timing.
& $ffmpeg -nostdin -v error -y -f lavfi -i 'testsrc2=size=640x360:rate=24' -f lavfi -i 'sine=frequency=440:sample_rate=48000' -vf 'trim=end_frame=1,tpad=stop_mode=clone:stop_duration=4' -t 4 -c:v libx264 -qp 16 -g 1 -c:a aac $still
if ($LASTEXITCODE) { throw 'Shader comparison fixture creation failed' }

function Get-FrameSample([string]$mode) {
    $env:DEKOY_ANIME4K=$mode
    $report=& "$root/bin/DekoyPlayer.exe" --test $still | Out-String
    Write-Host $report
    if ($LASTEXITCODE -or $report -notmatch "anime4k_configured=$mode" -or $report -notmatch 'frame_hash=([1-9][0-9]*)') {
        throw 'Unexpected shader configuration or missing D3D11 frame sample'
    }
    return $Matches[1]
}
$previous=$env:DEKOY_ANIME4K
try {
    $plain=Get-FrameSample '0'
    $enhanced=Get-FrameSample '1'
    if ($plain -eq $enhanced) { throw 'Anime4K did not change D3D11 output' }
    & "$PSScriptRoot/test.ps1" -Sample $Sample -RequireHardware
} finally {
    $env:DEKOY_ANIME4K=$previous
}
