# DEKOY desktop shell · Phase 10

## Windows x64

Build from the project root in PowerShell with Node.js on PATH and Microsoft's [Evergreen WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) installed.

~~~powershell
.\native\Desktop\build.ps1
.\DEKOY.exe
~~~

The default build also builds the separate native player. Close DEKOY and its player before rebuilding. Use -ShellOnly when the player has already been built. The script reuses the player's checksum-verified LLVM/MinGW toolchain, downloads the pinned WebView2 SDK from NuGet, checks its SHA-256 digest and generates a Windows icon from the existing DEKOY mark. The loader DLL and its license are copied beside DEKOY.exe. Build outputs are ignored by Git.

Keep the executable, loader and project files together. This development build uses the local Node.js installation and the existing player under native/DekoyPlayer/build/bin. It does not install a service. An installer and embedded video are outside Phase 10.

## Using the app

Start Dekoy.cmd opens DEKOY.exe when available. Run `"Start Dekoy.cmd" --browser` in Command Prompt for the previous browser experience. F11 toggles shell fullscreen. Native playback has its own window and controls. Launching the desktop app again focuses the existing window.

The desktop shell owns a hidden instance of serve.cjs on 127.0.0.1:4180. The regular browser launcher still uses 4178. The shell waits for a readiness signal from its child before navigating. If port 4180 is busy it reports an error instead of opening another service. A Windows job closes the shell's Node and MPV processes when the shell exits. The shell limits top-level navigation to its origin and sends user-initiated HTTPS popups to the default browser. Embedded trailer frames remain in WebView2.

WebView2 stores the desktop profile under %LOCALAPPDATA%\Dekoy\WebView2. To copy library data, open the old browser version in the same browser profile and origin you originally used. Select **Profile → Transfer library → Export library**. In the desktop app select **Profile → Transfer library → Import library** and choose the file. Lists merge, existing desktop episode progress and autoplay preferences take priority, and the app reloads. The file contains viewing history and title metadata. Keep it private. It does not transfer media paths, stream URLs, subtitles, credentials or cookies.

## Tests

With Playwright Core available to Node, close the desktop shell and run these commands from the root.

~~~powershell
.\native\DekoyPlayer\dependencies.ps1 -Tests
node tests/desktop.cjs
node tests/desktop.cjs --live
~~~

The test launches the actual executable with a temporary WebView2 test profile, an ephemeral debugging port and a generated silent clip. Normal launches do not enable debugging. The live option also checks AniList and trailer playback and depends on service availability. Run tests/bridge.cjs, tests/progress.cjs and tests/sources.cjs for the browser and native playback regressions. The player guide covers the prerequisites for those tests.
