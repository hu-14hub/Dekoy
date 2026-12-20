param([string]$Sample)
$ErrorActionPreference='Stop'
& "$PSScriptRoot/dependencies.ps1" -Tests
$root=Join-Path $PSScriptRoot 'build'
$ffmpeg="$root/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe"
$video=if ($Sample) { @('-stream_loop','-1','-i',(Resolve-Path -LiteralPath $Sample).Path,'-c:v','copy') }
else { @('-f','lavfi','-i','testsrc2=size=960x540:rate=24','-c:v','libx264') }
"1`n00:00:00,000 --> 00:00:30,000`nEnglish subtitles" | Set-Content -Encoding utf8 "$root/ui.srt"
@"
;FFMETADATA1
[CHAPTER]
TIMEBASE=1/1000
START=0
END=5000
title=Opening
[CHAPTER]
TIMEBASE=1/1000
START=5000
END=24000
title=Story
[CHAPTER]
TIMEBASE=1/1000
START=24000
END=28000
title=ED
[CHAPTER]
TIMEBASE=1/1000
START=28000
END=30000
title=Epilogue
"@ | Set-Content -Encoding ascii "$root/chapters.txt"
& $ffmpeg -nostdin -v error -y @($video[0..3]) -f lavfi -i anullsrc -i "$root/ui.srt" `
    -f ffmetadata -i "$root/chapters.txt" -map_chapters 3 -map 0:v:0 -map 1:a -map 1:a -map 2:s -t 30 -c:v $video[5] -c:a aac -c:s srt `
    -metadata:s:a:0 language=eng -metadata:s:a:1 language=jpn -metadata:s:s:0 language=eng "$root/controls.mkv"
if ($LASTEXITCODE) { throw 'UI fixture creation failed' }
& "$PSScriptRoot/build.ps1" -UiTest
& "$root/bin/PlayerUITest.exe" "$root/controls.mkv"
if ($LASTEXITCODE) { throw "Player UI test failed ($LASTEXITCODE)" }
