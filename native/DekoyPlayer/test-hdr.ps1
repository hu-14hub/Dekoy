# Run after build.ps1. Overrides affect only the hidden --test window.
$ErrorActionPreference='Stop'
& "$PSScriptRoot/dependencies.ps1" -Tests
$root=Join-Path $PSScriptRoot 'build'
$ff="$root/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe"
function New-HdrClip($name,$transfer,$pattern='testsrc2=size=960x540:rate=24'){
    $params=if ($transfer) { @('-bsf:v',"h264_metadata=colour_primaries=9:transfer_characteristics=$transfer`:matrix_coefficients=9") } else { @() }
    & $ff -nostdin -loglevel error -y -f lavfi -i $pattern -f lavfi -i 'sine=frequency=440:sample_rate=48000' -t 3 -c:v libx264 -pix_fmt yuv420p10le @params -preset ultrafast -c:a aac "$root/hdr-$name.mp4"
    if ($LASTEXITCODE) { throw 'HDR fixture failed' }
}
function Test-HdrClip($name,$mode,$source,$expected,$low=0,$high=31743){
    $start=[Diagnostics.ProcessStartInfo]::new()
    $start.FileName="$root/bin/DekoyPlayer.exe"
    $start.Arguments='--test "'+"$root/hdr-$name.mp4"+'"'
    $start.UseShellExecute=$false
    $start.RedirectStandardOutput=$true
    $start.EnvironmentVariables['DEKOY_TEST_HDR']=$mode
    $start.EnvironmentVariables['DEKOY_ANIME4K']=if($name -in 'hlg','adapt'){'Balanced'}else{'Off'}
    $proc=[Diagnostics.Process]::Start($start)
    try {
        if (!$proc.WaitForExit(20000)) { $proc.Kill(); throw 'Playback timeout' }
        $result=$proc.StandardOutput.ReadToEnd()
        Write-Host "$name $mode $result"
        if ($proc.ExitCode -or $result -notmatch "source_trc=$source output_mode=$expected .*hdr_failed=0" -or
            $result -notmatch 'eof=1 video=1') { throw 'Wrong output or playback failure' }
        if ($expected -in 1,2,3 -and ($result -notmatch 'peak_fp16=(\d+)' -or [int]$Matches[1] -lt $low -or [int]$Matches[1] -gt $high)) {
            throw 'Unexpected scRGB pixel range'
        }
        if ($name -notin 'level','adapt' -and $result -notmatch 'changing_pixels=1') { throw 'Frozen output' }
        if ($name -in 'hlg','adapt' -and $result -notmatch 'anime4k_configured=1') { throw 'Anime4K inactive' }
        if ($name -eq 'adapt') {
            $samples=[regex]::Matches($result,'center_green=(\d+)') | ForEach-Object { [int]$_.Groups[1].Value }
            if ($result -notmatch 'display_peak=0' -or $samples.Count -ne 4 -or
                [Math]::Abs($samples[0]-$samples[1]) -gt 2 -or
                $samples[1] -le $samples[2] -or $samples[2] -le $samples[3]) {
                throw "Expected stable gray followed by gradual exposure adaptation on SDR. Got $samples"
            }
        }
    } finally { $proc.Dispose() }
}
# The center patch stays fixed as its surround brightens after one second.
New-HdrClip adapt 0 "color=c=0x606060:size=960x540:rate=24,drawbox=color=0x888888:t=fill:enable='gte(t,1)',drawbox=x=400:y=190:w=160:h=160:color=0x808080:t=fill"
Test-HdrClip adapt cinema-sdr 1 4
New-HdrClip pq 16
New-HdrClip hlg 18
New-HdrClip sdr 0
# 722 on the 10-bit limited range PQ scale is approximately 1000 nits.
New-HdrClip level 16 'color=c=white:size=960x540:rate=24,format=yuv420p10le,lutyuv=y=722'
Test-HdrClip pq fallback 2 0
Test-HdrClip pq original 2 0
Test-HdrClip pq native 2 1 16384
Test-HdrClip level native 2 1 18560 19080
Test-HdrClip hlg native 3 1 15360
Test-HdrClip sdr native 1 0
Test-HdrClip sdr expand 1 2 16384 17280
Test-HdrClip sdr cinema 1 3 17281 18944
Test-HdrClip sdr cinema-sdr 1 4
Test-HdrClip pq cinema 2 1 16384
Test-HdrClip pq cinema-sdr 2 0
