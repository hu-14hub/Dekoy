param([ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version='0.21.11',[switch]$Live,[switch]$VerifyOnly)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../..").Path
$setup="$root/dist/DEKOY-$Version-windows-x64-setup.exe"
$install=Join-Path $env:LOCALAPPDATA 'Programs\DEKOY Desktop'
$link=Join-Path ([Environment]::GetFolderPath('Programs')) 'DEKOY Desktop.lnk'
$key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\DEKOY.Desktop'
if ((Get-FileHash $setup).Hash -ne ((Get-Content "$setup.sha256") -split ' ')[0]) { throw 'Setup checksum mismatch' }
function Confirm-InstalledFiles {
    $entry=Get-ItemProperty $key
    if ($entry.InstallLocation -ne $install -or $entry.DisplayVersion -ne $Version) { throw 'Invalid Apps registration' }
    if (Test-Path "$install/streaming/node_modules/ip/lib/ip.js") { throw 'Obsolete tracker dependency remains' }
    Push-Location -LiteralPath $install
    try {
        & "$install/runtime/node.exe" -e "require('./streaming/arabic-subtitles.cjs').createArabicSearch();require('./streaming/subtitle-settings.cjs').createSubtitleSettings().run('subtitle-settings').then(rows=>require('node:assert/strict').deepEqual(rows.map(r=>r.id).sort(),['animetosho','opensubtitles','subdl','subsource','wyzie']))"
        if ($LASTEXITCODE) { throw 'Subtitle provider verification failed' }
        & "$install/runtime/node.exe" -e "const m=require('./streaming/multi-provider.cjs');m.createMultiProvider();require('node:assert/strict').deepEqual(Object.keys(m.providerNames),['tsukihime','animetosho','nyaa','nekobt','anirena']);Promise.all(['release-selector','torrent-engine','stream-server'].map(n=>import('./streaming/'+n+'.mjs'))).catch(e=>{console.error(e);process.exitCode=1})"
        if ($LASTEXITCODE) { throw 'Installed Smart Stream runtime check failed' }
    } finally { Pop-Location }
    $shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut($link)
    if ($shortcut.TargetPath -ne "$install\DEKOY.exe") { throw 'Invalid shortcut' }
    $stage="$root/native/DekoyPlayer/build/package/app"
    $manifest=@(Get-Content "$root/native/DekoyPlayer/build/package/remove.nsh" | Where-Object { $_.StartsWith('Delete "$INSTDIR\') })
    if (!$manifest.Count) { throw 'Missing package manifest' }
    foreach ($name in 'onnxruntime.dll','onnxruntime_providers_shared.dll','silero_vad.onnx','LICENSE.silero',
        'LICENSE','ThirdPartyNotices.txt','msvcp140.dll','msvcp140_1.dll','vcruntime140.dll','vcruntime140_1.dll') {
        if ($manifest -notcontains ('Delete "$INSTDIR\vad\'+$name+'"')) { throw "AutoSync file missing from manifest: $name" }
    }
    $shaders=@(Get-ChildItem "$root/native/DekoyPlayer/Anime4K" -File -Filter '*.glsl')
    if ($shaders.Count -ne 10) { throw 'Unexpected Anime4K source set' }
    foreach ($shader in $shaders) {
        if ((Get-FileHash "$install/Anime4K/$($shader.Name)").Hash -ne (Get-FileHash $shader.FullName).Hash) {
            throw "Incorrect shader $($shader.Name)"
        }
    }
    foreach ($line in $manifest) {
        $file=$line.Substring('Delete "$INSTDIR\'.Length).TrimEnd('"')
        if ((Get-FileHash "$install\$file").Hash -ne (Get-FileHash "$stage/$file").Hash) { throw "Mismatch: $file" }
    }
    Write-Host "AutoSync dependencies, ten shaders, shortcut, registration and $($manifest.Count) file hashes passed"
}
if ($VerifyOnly) { Confirm-InstalledFiles; return }
if ((Test-Path $install) -or (Test-Path $key) -or (Test-Path $link) -or (Get-Process DEKOY -ErrorAction SilentlyContinue)) {
    throw 'Run on a clean test account with DEKOY closed and no existing DEKOY Desktop installation.'
}
function Invoke-SetupTest($file) {
    $p=Start-Process -FilePath $file -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "Setup failed with status $($p.ExitCode)" }
}
$previous=$env:DEKOY_TEST_INSTALL
try {
    Invoke-SetupTest $setup
    Confirm-InstalledFiles
    $marker=Join-Path $install "test-$([guid]::NewGuid()).txt"
    Set-Content -LiteralPath $marker -Value 'preserve'
    Set-Content -LiteralPath "$install\app.js" -Value 'repair test'
    Invoke-SetupTest $setup
    if ((Get-FileHash "$install\app.js").Hash -ne (Get-FileHash "$stage/app.js").Hash) { throw 'Repair failed' }
    Write-Host 'Reinstall and repair passed'
    $env:DEKOY_TEST_INSTALL=$install
    $options=@('--anime4k')
    if ($Live) { $options+='--live' }
    & node "$root/tests/desktop.cjs" @options
    if ($LASTEXITCODE) { throw 'Installed application test failed' }
} finally {
    $env:DEKOY_TEST_INSTALL=$previous
    if ((Test-Path $key) -and (Get-ItemProperty $key).InstallLocation -eq $install) {
        Invoke-SetupTest "$install\Uninstall.exe"
    }
    if ((Test-Path $key) -or (Test-Path $link) -or (Test-Path "$install\DEKOY.exe")) { throw 'Incomplete uninstall' }
    if ($marker) {
        if ((Get-Content -LiteralPath $marker) -ne 'preserve') { throw 'Uninstaller changed user data' }
        Remove-Item -LiteralPath $marker
        if (!(Get-ChildItem -LiteralPath $install -Force)) { [IO.Directory]::Delete($install) }
        else { throw 'Unexpected files after uninstall' }
        Write-Host 'Uninstall and preservation of other files passed'
    }
}
