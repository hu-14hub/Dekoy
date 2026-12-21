# DEKOY for Windows x64

## Install

Run DEKOY-0.14.0-windows-x64-setup.exe as your Windows user on Windows 10 or 11 x64. Open **DEKOY Desktop** from Start. Installation uses %LOCALAPPDATA%\Programs\DEKOY Desktop. Close DEKOY before running setup again to repair or update the installed files. The application uses the same desktop profile, library configuration and port 4180 as the development shell.

The package includes the Windows shell, the Direct3D player and libmpv 0.42.0 LGPL, WebView2Loader, the Microsoft [offline Evergreen WebView2 installer](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution), a private Node.js 26.14.0 runtime and the application assets. It reuses a registered WebView2 runtime when present. Installation and local playback require no separate dependency downloads. Online discovery, remote streams and trailers still require connectivity. No episodes or private source configuration are distributed.

Remove **DEKOY** through Settings → Apps. The uninstaller leaves shared WebView2, personal media, subtitle preferences, library and WebView profile data intact. Silent installation and removal accept /S.

## Build

From a Git checkout on Windows x64 with PowerShell, Git, curl.exe and tar.exe, run the following command.

~~~powershell
.\native\Packaging\build.ps1 -Version 0.14.0
~~~

The first build requires internet access. The script verifies pinned downloads, builds a dedicated executable that launches runtime\node.exe by absolute path, and creates the NSIS installer and SHA-256 checksum under dist. Each build packages tracked application files from the working tree. Review local changes first. The build cache is under native\DekoyPlayer\build. Update the pinned runtime versions, URLs and checksums together when refreshing dependencies.

The current build is unsigned. For public releases, review asset redistribution permissions and third-party notices, sign the application and installer with the publisher's certificate and regenerate the checksum after signing.

## Verification

Use a clean test account without an existing DEKOY Desktop installation. Node.js and playwright-core are required on the build machine for the test harness. Run the player dependency script with -Tests for FFmpeg.

~~~powershell
.\native\DekoyPlayer\dependencies.ps1 -Tests
.\native\Packaging\test.ps1 -Live
~~~

The test performs a real per-user install, verifies the manifest and Start shortcut, exercises repair and runs the installed application with a restricted PATH and temporary WebView profile. It uninstalls and checks that an unrelated test file survives. Omit -Live for offline application checks. To test the WebView2 provisioning branch, use a fresh Windows VM without Evergreen installed. Do not remove a shared runtime from a working machine.
