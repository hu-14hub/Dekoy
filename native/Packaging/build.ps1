param([ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version='0.21.19')
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../..").Path
$build="$root/native/DekoyPlayer/build"
$cache="$build/package"
$dist="$root/dist"
$app="$cache/app"
New-Item -ItemType Directory -Force $app,$dist | Out-Null

function Get-VerifiedFile($name,$url,$digest) {
    $file="$cache/$name"
    if (!(Test-Path $file) -or (Get-FileHash $file).Hash -ne $digest) {
        curl.exe -fLsS --retry 3 -o $file $url
        if ($LASTEXITCODE) { throw "Download failed for $name" }
    }
    if ((Get-FileHash $file).Hash -ne $digest) { throw "Invalid checksum for $name" }
}
Get-VerifiedFile nsis.zip 'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.11/nsis-3.11.zip' 'C7D27F780DDB6CFFB4730138CD1591E841F4B7EDB155856901CDF5F214394FA1'
Get-VerifiedFile node.zip 'https://nodejs.org/dist/v26.14.0/node-v26.14.0-win-x64.zip' '3A86E25CDDBF8D669289F91130C59BA6B0D4A0F4726A5A1D85F26EA50806920C'
Get-VerifiedFile WebView2.exe 'https://msedge.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/d12b912b-206f-4527-a4ae-0133f69b69e6/MicrosoftEdgeWebView2RuntimeInstallerX64.exe' '6CC7C2C8B4B220AAC1D593AA80B1BEC425933CFC5C57F2A0156409FC13580E01'
$signature=Get-AuthenticodeSignature "$cache/WebView2.exe"
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation,') {
    throw 'Invalid WebView2 installer signature'
}
tar.exe -xf "$cache/nsis.zip" -C $cache
if ($LASTEXITCODE) { throw 'NSIS extraction failed' }
$node='node-v26.14.0-win-x64'
tar.exe -xf "$cache/node.zip" -C $cache "$node/node.exe" "$node/LICENSE"
if ($LASTEXITCODE) { throw 'Node extraction failed' }
& "$root/native/Desktop/build.ps1" -ShellOnly -DistributionDir $app
New-Item -ItemType Directory -Force "$app/runtime" | Out-Null
Copy-Item "$cache/$node/node.exe","$cache/$node/LICENSE" "$app/runtime" -Force
# Include only tracked application files and the exact native outputs.
$files=git -C $root ls-files
if ($LASTEXITCODE) { throw 'Build from a Git checkout' }
$files=@($files | Where-Object { $_ -cmatch '^(index\.html|OFL\.txt|[\w-]+\.(c?js|css)|anilist/[\w-]+\.js|(art|logos)/[\w.-]+\.(jpg|svg|png|webp|md))$' })
$files+='account/sync.cjs'
$files+='Manrope.ttf','Nunito.ttf','Nunito-OFL.txt'
$files+=@(git -C $root ls-files ':(glob)streaming/*.cjs' ':(glob)streaming/*.mjs' ':(glob)streaming/package*.json')
# Prevent a successful build that silently omits a new Smart Stream module.
foreach ($module in 'tsukihime-client.cjs','release-discovery.cjs','animetosho-discovery.cjs',
    'nyaa-doh.cjs','nyaa-discovery.cjs','nekobt-discovery.cjs','anirena-client.cjs','anirena-discovery.cjs','multi-provider.cjs',
    'release-selector.mjs','stream-history.cjs','release-score.mjs','subtitle-tracks.mjs','arabic-subtitles.cjs',
    'subtitle-identity.cjs','subtitle-settings.cjs','subtitle-engine.cjs','subtitle-keys.cjs','subtitle-selection.cjs',
    'subtitle-archive.cjs','subtitle-text.cjs','animetosho-subtitles.cjs','opensubtitles.cjs',
    'subdl.cjs','subsource.cjs','wyzie.cjs','torrent-engine.mjs','peer-network.mjs','playback-cache.mjs','stream-server.mjs') {
    if ($files -cnotcontains "streaming/$module") { throw "Missing Smart Stream module $module" }
}
# The tracker override is a local package. Install a copy instead of a junction.
$files+='streaming/.npmrc','streaming/tracker-ipv4/package.json','streaming/tracker-ipv4/index.cjs'
foreach ($file in $files) {
    New-Item -Type Directory -Force (Split-Path "$app/$file") | Out-Null
    Copy-Item -LiteralPath "$root/$file" -Destination "$app/$file" -Force
}
# Desktop/build.ps1 stages the pinned ONNX Runtime and Silero files.
# Ship only the required x64 redistributables locally alongside ONNX.
$vadFiles=@('onnxruntime.dll','onnxruntime_providers_shared.dll','silero_vad.onnx','LICENSE.silero','LICENSE','ThirdPartyNotices.txt')
if (![Environment]::Is64BitProcess) { throw 'Run packaging from x64 PowerShell' }
$crt=if ($env:VCToolsRedistDir) { "$env:VCToolsRedistDir/x64/Microsoft.VC*.CRT" } else { [Environment]::SystemDirectory }
foreach ($name in 'msvcp140.dll','msvcp140_1.dll','vcruntime140.dll','vcruntime140_1.dll') {
    $source=(Resolve-Path "$crt/$name").Path
    $signature=Get-AuthenticodeSignature -LiteralPath $source
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation,' -or
        (Get-Item -LiteralPath $source).VersionInfo.FileMinorPart -lt 50) {
        throw "Requires Microsoft-signed Visual C++ 14.50 or later for $name"
    }
    Copy-Item -LiteralPath $source -Destination "$app/vad/$name" -Force
    $vadFiles+=$name
}
foreach ($name in $vadFiles) {
    if (!(Get-Item -LiteralPath "$app/vad/$name").Length) { throw "Missing AutoSync dependency $name" }
    $files+="vad/$name"
}
# Ship the DEKOY refinement hooks alongside the nine upstream shaders.
$shaders=@('Dekoy_Refine.glsl','Anime4K_Clamp_Highlights.glsl')
foreach ($size in 'S','M','L','VL') {
    $shaders+="Anime4K_Restore_CNN_$size.glsl","Anime4K_Upscale_CNN_x2_$size.glsl"
}
New-Item -ItemType Directory -Force "$app/Anime4K" | Out-Null
foreach ($name in $shaders) {
    $source="$root/native/DekoyPlayer/Anime4K/$name"
    if (!(Select-String -LiteralPath $source -Pattern '^//!HOOK ' -Quiet)) { throw "Invalid shader $name" }
    Copy-Item -LiteralPath $source -Destination "$app/Anime4K/$name" -Force
    $files+="Anime4K/$name"
}
# Restore only the locked runtime tree in the staging area, never the developer's node_modules.
Copy-Item "$root/streaming/dependencies.ps1" "$app/streaming" -Force
& "$app/streaming/dependencies.ps1" -Production
$modules=(Resolve-Path "$app/streaming/node_modules").Path
$dependencies=Get-ChildItem -LiteralPath $modules -Recurse -Force -File |
    Where-Object { $_.Name -ne 'native.tar.gz' } |
    ForEach-Object { 'streaming\node_modules'+$_.FullName.Substring($modules.Length) }
$files+=$dependencies
$files+='DEKOY.exe','WebView2Loader.dll','WebView2Loader.LICENSE.txt','libmpv-2.dll','LICENSE.LGPL','runtime/node.exe','runtime/LICENSE'
$files=$files | ForEach-Object { $_.Replace('/','\') }
$files | ForEach-Object {
    if ($_ -match '["$]' -or $_ -match '[^\x20-\x7e]') { throw "Unsupported installer path $_" }
    $dir=Split-Path $_
    'SetOutPath "$INSTDIR\'+$dir+'"'
    'File "${CACHE}\app\'+$_+'"'
} | Set-Content -Encoding ascii "$cache/install.nsh"
$files | ForEach-Object { 'Delete "$INSTDIR\'+$_+'"' } | Set-Content -Encoding ascii "$cache/remove.nsh"
$dependencies | ForEach-Object {
    $dir=Split-Path $_
    while ($dir -and $dir -ne 'streaming') {
        $dir
        $dir=Split-Path $dir
    }
} | Sort-Object -Descending -Unique | ForEach-Object {
    'RMDir "$INSTDIR\'+$_+'"'
} | Add-Content -Encoding ascii "$cache/remove.nsh"
$target="$dist/DEKOY-$Version-windows-x64-setup.exe"
& "$cache/nsis-3.11/makensis.exe" /V2 "/DCACHE=$cache" "/DVERSION=$Version" "/DTARGET=$target" "$PSScriptRoot/setup.nsi"
if ($LASTEXITCODE) { throw 'Installer build failed' }
$hash=(Get-FileHash $target).Hash.ToLowerInvariant()
"$hash  $(Split-Path $target -Leaf)" | Set-Content -Encoding ascii "$target.sha256"
Write-Host "Built $target ($hash)"
