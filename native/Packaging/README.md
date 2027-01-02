# DEKOY for Windows x64

## Install

Run DEKOY-0.21.11-windows-x64-setup.exe as your Windows user on Windows 10 or 11 x64. Open **DEKOY Desktop** from Start. Installation uses %LOCALAPPDATA%\Programs\DEKOY Desktop. Close DEKOY before running setup again to repair or update the installed files. The application uses the same desktop profile, library configuration and port 4180 as the development shell.

The package includes all nine Anime4K GLSL files with their original MIT notices, the Windows shell, the Direct3D player and libmpv 0.42.0 LGPL, WebView2Loader, the Microsoft [offline Evergreen WebView2 installer](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution), a private Node.js 26.14.0 runtime and the application assets. It reuses a registered WebView2 runtime when present. Installation and local playback require no separate dependency downloads. Online discovery, remote streams and trailers still require connectivity. No episodes or private source configuration are distributed.

Open **Profile → Subtitle providers** to choose providers and manage Windows-encrypted keys. During episode playback, press **C** to select an Arabic track or find subtitles. The installer leaves provider preferences and personal keys in the Windows user profile.

AutoSync runs locally using the packaged Silero VAD v6.3 model, ONNX Runtime CPU 1.32.0, license notices and x64 Visual C++ runtime libraries in the vad directory. Open Subtitle settings > AutoSync during playback to choose Automatic, Offset only or Off. Audio-based matching requires Windows build 20348 or newer and audible playback. Reference-track matching can work without audio capture.

Press G during playback for Anime4K settings. Ctrl+5 enables Automatic and Ctrl+0 returns to Off. Press D for statistics. Shaders are installed under Anime4K beside DEKOY.exe. No separate shader download is needed.

Remove **DEKOY** through Settings → Apps. The uninstaller leaves shared WebView2, personal media, subtitle preferences, library and WebView profile data intact. Silent installation and removal accept /S.

## Build

Use a 64-bit build shell with Microsoft-signed Visual C++ 14.50 or newer runtime files in the Visual Studio VCToolsRedistDir or the installed x64 redistributable. From a Git checkout on Windows x64 with PowerShell, Git, curl.exe and tar.exe, run the following command.

~~~powershell
.\native\Packaging\build.ps1 -Version 0.21.11
~~~

The first build requires internet access. The script verifies pinned downloads, builds a dedicated executable that launches runtime\node.exe by absolute path, and creates the NSIS installer and SHA-256 checksum under dist. Each build packages tracked application files from the working tree. Review local changes first. The build cache is under native\DekoyPlayer\build. Update the pinned runtime versions, URLs and checksums together when refreshing dependencies.

The current build is unsigned. For public releases, review asset redistribution permissions and third-party notices, sign the application and installer with the publisher's certificate and regenerate the checksum after signing.

## Tracker dependency

Version 0.17.8 replaces the registry package `ip` under bittorrent-tracker 11.2.3 with DEKOY's local unsigned IPv4 formatter. This tracker version only calls `toString(uint32)` when parsing UDP announces. The override path resolves relative to the tracker directory. Keep `streaming/.npmrc` with the local package so npm installs ordinary files for NSIS. Review the API and override when changing the tracker version.

Run `npm audit --prefix streaming`, `npm audit --prefix streaming --omit=dev` and `node --test tests/tracker-ipv4.mjs` after restoring dependencies. Upgrade verification checks for leftover vulnerable code.

## Phase 18.7 Smart Stream verification

The build checks the tracked four-provider modules before packaging. VerifyOnly loads discovery, selection and streaming with the installed Node runtime and verifies installed files against the staging manifest.

For an explicitly authorized public P2P playback test, close DEKOY Desktop and set DEKOY_TEST_INSTALL to the installed folder. Run `node tests/desktop.cjs --public-provider=nyaa 154587` with one of tsukihime, animetosho, nyaa, nekobt or anirena. This exposes your IP and can upload torrent pieces. Each invocation uses a fresh temporary profile, enables just that provider, checks native playback and forward and backward seeks, then stops playback and checks session cleanup. The optional final argument is the AniList ID and defaults to Frieren, episode 1. The ordinary installer checks do not join public swarms.

## Phase 20.6 AutoSync verification

After VerifyOnly, set DEKOY_TEST_INSTALL to the installed application directory and prepare the player test dependencies. Run node tests/desktop.cjs with --vad to verify the packaged inference library under restricted PATH, --sync for modes and manual overrides, and --drift for speech-only tracking. The opt-in --public-audio-sync and --public-drift tests use real public P2P anime playback and temporary subtitle timing changes. They expose the IP address to peers and may upload pieces.

## Verification

For an existing installation, run .\native\Packaging\test.ps1 -VerifyOnly with the matching build artifacts. This checks the registered version, shortcut, installed manifest and shader hashes without installing or uninstalling. Set DEKOY_TEST_INSTALL to the installed directory and DEKOY_TEST_SAMPLE to a local video with audio to run node tests/desktop.cjs --anime4k with a temporary profile.

Use a clean test account without an existing DEKOY Desktop installation. Node.js and playwright-core are required on the build machine for the test harness. Run the player dependency script with -Tests for FFmpeg.

~~~powershell
.\native\DekoyPlayer\dependencies.ps1 -Tests
.\native\Packaging\test.ps1 -Live
~~~

The test performs a real per-user install, verifies the manifest and Start shortcut, exercises repair and runs the installed application with a restricted PATH and temporary WebView profile. It uninstalls and checks that an unrelated test file survives. Omit -Live for offline application checks. To test the WebView2 provisioning branch, use a fresh Windows VM without Evergreen installed. Do not remove a shared runtime from a working machine.
