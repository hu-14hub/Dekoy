param([string]$Sample)
$ErrorActionPreference='Stop'
& "$PSScriptRoot/dependencies.ps1" -Tests
$root=Join-Path $PSScriptRoot 'build'
$ffmpeg="$root/ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe"
$video=if ($Sample) { @('-stream_loop','-1','-i',(Resolve-Path -LiteralPath $Sample).Path,'-c:v','copy') }
else { @('-f','lavfi','-i','testsrc2=size=960x540:rate=24','-c:v','libx264') }
"1`n00:00:00,000 --> 00:00:30,000`nEnglish subtitles" | Set-Content -Encoding utf8 "$root/ui.srt"
$arabic=-join [char[]](0x645,0x631,0x62D,0x628,0x627)
"1`n00:00:00,000 --> 00:00:30,000`n$arabic" | Set-Content -Encoding utf8 "$root/arabic.srt"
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
    -f ffmetadata -i "$root/chapters.txt" -i "$root/arabic.srt" -map_chapters 3 -map 0:v:0 -map 1:a -map 1:a -map 2:s -map 4:s -t 30 -c:v $video[5] -c:a aac -c:s srt `
    -metadata:s:a:0 language=eng -metadata:s:a:1 language=jpn -metadata:s:s:0 language=eng -metadata:s:s:1 language=ara "$root/controls.mkv"
if ($LASTEXITCODE) { throw 'UI fixture creation failed' }
"1`n00:00:00,000 --> 00:00:29,000`nExternal SRT" | Set-Content -Encoding utf8 "$root/字幕 en.srt"
"WEBVTT`n`n00:00:00.000 --> 00:00:29.000`nExternal VTT" | Set-Content -Encoding utf8 "$root/caption.vtt"
@"
[Script Info]
ScriptType: v4.00+
PlayResX: 960
PlayResY: 540
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Main,Arial,32,&H0066DDFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,2,0,8,10,10,106,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:29.00,Main,,0,0,0,,{\i1}External ASS{\i0}
"@ | Set-Content -Encoding utf8 "$root/styled.ass"
@"
[Script Info]
ScriptType: v4.00
[V4 Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, TertiaryColour, BackColour, Bold, Italic, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, AlphaLevel, Encoding
Style: Default,Arial,22,16777215,65535,0,0,0,0,1,2,0,2,10,10,12,0,1
[Events]
Format: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: Marked=0,0:00:00.00,0:00:29.00,Default,,0,0,0,,External SSA
"@ | Set-Content -Encoding utf8 "$root/styled.ssa"
& "$PSScriptRoot/build.ps1" -UiTest
& "$root/bin/PlayerUITest.exe" "$root/controls.mkv"
if ($LASTEXITCODE) { throw "Player UI test failed ($LASTEXITCODE)" }
