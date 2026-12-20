param([string]$Sample)
$ErrorActionPreference='Stop'
& "$PSScriptRoot/dependencies.ps1" -Tests
$root=Join-Path $PSScriptRoot 'build'
$player="$root/bin/DekoyPlayer.exe"
if (!(Test-Path $player)) { throw 'Run build.ps1 first.' }
$ffmpeg="$root/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe"
$mp4="$root/Playback sample.mp4"
$mkv="$root/再生 test.mkv"
if ($Sample) {
    $source=(Resolve-Path -LiteralPath $Sample).Path
    & $ffmpeg -nostdin -v error -y -i $source -map 0:v:0 -map 0:a:0 -t 6 -c copy $mp4
} else {
    & $ffmpeg -nostdin -v error -y -f lavfi -i 'testsrc2=size=1280x720:rate=30' -f lavfi -i 'sine=frequency=440:sample_rate=48000' -t 6 -c:v libx264 -preset ultrafast -c:a aac $mp4
}
if ($LASTEXITCODE -ne 0) { throw 'MP4 fixture creation failed' }
& $ffmpeg -nostdin -v error -y -i $mp4 -c copy $mkv
if ($LASTEXITCODE -ne 0) { throw 'MKV fixture creation failed' }

function Test-LocalPlayback([string]$file,[switch]$Software,[switch]$Invalid) {
    $start=[Diagnostics.ProcessStartInfo]::new()
    $start.FileName=$player
    $mode=if ($Software) { '--software ' } else { '' }
    $start.Arguments='--test '+$mode+'"'+$file+'"'
    $start.UseShellExecute=$false
    $start.CreateNoWindow=$true
    $start.RedirectStandardOutput=$true
    $start.RedirectStandardError=$true
    $proc=[Diagnostics.Process]::Start($start)
    try {
        if (!$proc.WaitForExit(25000)) { $proc.Kill(); throw 'Playback timed out' }
        $report=$proc.StandardOutput.ReadToEnd().Trim()
        $err=$proc.StandardError.ReadToEnd().Trim()
        if ($Invalid) {
            if ($proc.ExitCode -ne 1 -or !$err) { throw 'Expected a handled error' }
            Write-Host "Handled invalid input: $err"
            return
        }
        Write-Host "$file $mode$report"
        if ($proc.ExitCode -ne 0 -or $report -notmatch 'eof=1 video=1') { throw "Playback failed: $err" }
        if ($Software -and $report -match 'hwdec=d3d11va') { throw 'Software override failed' }
    } finally { $proc.Dispose() }
}
Test-LocalPlayback $mp4
Test-LocalPlayback $mkv
Test-LocalPlayback $mkv -Software
Test-LocalPlayback "$root/missing.mp4" -Invalid
Set-Content -LiteralPath "$root/broken.mkv" -Value 'Invalid media' -Encoding ascii
Test-LocalPlayback "$root/broken.mkv" -Invalid
