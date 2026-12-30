param([Parameter(Mandatory)][string]$Output,[Parameter(Mandatory)][string]$Runtime)
$ErrorActionPreference='Stop'
$src=(Resolve-Path "$PSScriptRoot/..").Path
if((Get-FileHash "$Runtime/node.exe").Hash -ne '14C768F33959DD5678C37BE4D8C31784F6821DEDD3B7FE49831858D6D1345623' -or
 (Get-FileHash "$Runtime/LICENSE").Hash -ne 'CBC91DBA25C546898544155E1C0FCE897F00E3F1DF0AFC795B8DA891D38F92D9'){throw 'Expected the audited Node x64 runtime and LICENSE'}
if((Test-Path $Output) -or (Test-Path "$Output.zip")){throw 'Choose a fresh folder'}
$dest=(New-Item -ItemType Directory -Path $Output).FullName
New-Item -ItemType Directory "$dest/runtime" | Out-Null
Copy-Item "$Runtime/node.exe","$Runtime/LICENSE" "$dest/runtime"
$files=git -c "safe.directory=$($src.Replace('\','/'))" -C $src ls-files
if($LASTEXITCODE){throw 'Git source required'}
foreach($name in $files){
 if($name -cnotmatch '^(index\.html|OFL\.txt|Nunito-OFL\.txt|Manrope\.ttf|Nunito\.ttf|[\w-]+\.(js|css)|anilist/[\w-]+\.js|(art|logos)/[\w.-]+\.(jpg|svg|png|webp|md)|streaming/[\w-]+\.cjs|account/sync\.cjs|(player-preferences|player-process|profile-store|serve|supabase-config|media-sources|account-flow|account-service|account-vault)\.cjs)$'){continue}
 New-Item -Force -ItemType Directory -Path (Split-Path "$dest/$name")|Out-Null
 Copy-Item -LiteralPath "$src/$name" -Destination "$dest/$name"
}
Copy-Item "$PSScriptRoot/account-preview.cjs","$PSScriptRoot/TEST-ACCOUNTS.txt" $dest
@('@echo off','setlocal','cd /d "%~dp0"','"runtime\node.exe" account-preview.cjs','if errorlevel 1 pause')|Set-Content -Encoding ascii "$dest/Try Dekoy Accounts.cmd"
& "$dest/runtime/node.exe" "$dest/account-preview.cjs" --self-test
if($LASTEXITCODE){throw 'Self-test failed'}
[System.IO.Compression.ZipFile]::CreateFromDirectory($dest,"$dest.zip")
Get-Item "$dest.zip" |Select-Object FullName,Length
(Get-FileHash "$dest.zip").Hash
