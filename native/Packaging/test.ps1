param([ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version='0.12.0',[switch]$Live)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../..").Path
$setup="$root/dist/DEKOY-$Version-windows-x64-setup.exe"
$install=Join-Path $env:LOCALAPPDATA 'Programs\DEKOY Desktop'
$link=Join-Path ([Environment]::GetFolderPath('Programs')) 'DEKOY Desktop.lnk'
$key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\DEKOY.Desktop'
if ((Test-Path $install) -or (Test-Path $key) -or (Test-Path $link) -or (Get-Process DEKOY -ErrorAction SilentlyContinue)) {
    throw 'Run on a clean test account with DEKOY closed and no existing DEKOY Desktop installation.'
}
if ((Get-FileHash $setup).Hash -ne ((Get-Content "$setup.sha256") -split ' ')[0]) { throw 'Setup checksum mismatch' }
function Invoke-SetupTest($file) {
    $p=Start-Process -FilePath $file -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "Setup failed with status $($p.ExitCode)" }
}
$previous=$env:DEKOY_TEST_INSTALL
try {
    Invoke-SetupTest $setup
    $entry=Get-ItemProperty $key
    if ($entry.InstallLocation -ne $install -or $entry.DisplayVersion -ne $Version) { throw 'Invalid Apps registration' }
    $shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut($link)
    if ($shortcut.TargetPath -ne "$install\DEKOY.exe") { throw 'Invalid shortcut' }
    $stage="$root/native/DekoyPlayer/build/package/app"
    $manifest=Get-Content "$root/native/DekoyPlayer/build/package/remove.nsh"
    foreach ($line in $manifest) {
        $file=$line.Substring('Delete "$INSTDIR\'.Length).TrimEnd('"')
        if ((Get-FileHash "$install\$file").Hash -ne (Get-FileHash "$stage/$file").Hash) { throw "Mismatch: $file" }
    }
    Write-Host "Install, shortcut, registration and $($manifest.Count) file hashes passed"
    $marker=Join-Path $install "test-$([guid]::NewGuid()).txt"
    Set-Content -LiteralPath $marker -Value 'preserve'
    Set-Content -LiteralPath "$install\app.js" -Value 'repair test'
    Invoke-SetupTest $setup
    if ((Get-FileHash "$install\app.js").Hash -ne (Get-FileHash "$stage/app.js").Hash) { throw 'Repair failed' }
    Write-Host 'Reinstall and repair passed'
    $env:DEKOY_TEST_INSTALL=$install
    $options=@()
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
