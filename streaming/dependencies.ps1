param([switch]$Production)
# Restore the isolated WebTorrent dependency tree without running npm lifecycle scripts.
$ErrorActionPreference='Stop'
if ((node -p "process.platform+'-'+process.arch") -ne 'win32-x64') { throw 'Requires Windows x64 Node.js' }
$archive=Join-Path $PSScriptRoot 'node_modules/node-datachannel/native.tar.gz'
$binary=Join-Path $PSScriptRoot 'node_modules/node-datachannel/build/Release/node_datachannel.node'
$options=if ($Production) { @('--omit=dev','--no-bin-links') } else { @() }
npm.cmd ci @options --prefix "$PSScriptRoot" --ignore-scripts --include=optional --no-fund
if ($LASTEXITCODE) { throw 'Cannot restore pinned WebTorrent dependencies' }
$url='https://github.com/murat-dogan/node-datachannel/releases/download/v0.32.3/node-datachannel-v0.32.3-napi-v8-win32-x64.tar.gz'
curl.exe -fsSL --retry 3 -o $archive $url
if ($LASTEXITCODE -or (Get-FileHash $archive).Hash -ne '3BFACC4125B296197FE9E22EBD9A52F05321C50ACA9D80B92897507F898C12C3') {
    throw 'Cannot verify the native WebRTC package'
}
tar.exe -xf $archive -C (Split-Path $archive) build/Release/node_datachannel.node
if ($LASTEXITCODE -or (Get-FileHash $binary).Hash -ne '9C994ED1262F12313694D34F18A4B8E291B21790360D603A78CD23A4F5539B25') {
    throw 'Cannot verify the native WebRTC module'
}
Write-Host 'WebTorrent dependencies ready'
