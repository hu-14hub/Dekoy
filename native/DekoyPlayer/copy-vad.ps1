param([string]$Destination)
$ErrorActionPreference='Stop'
$ort="$PSScriptRoot/build/ort/onnxruntime-win-x64-1.32.0"
New-Item -ItemType Directory -Force "$Destination/vad" | Out-Null
Copy-Item "$ort/lib/onnxruntime.dll","$ort/lib/onnxruntime_providers_shared.dll","$ort/LICENSE","$ort/ThirdPartyNotices.txt","$PSScriptRoot/build/silero_vad.onnx","$PSScriptRoot/build/LICENSE.silero" "$Destination/vad" -Force
