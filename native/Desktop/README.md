# DEKOY desktop shell · Phase 14

## Windows x64

Build from the project root in PowerShell with Node.js on PATH and Microsoft's [Evergreen WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) installed.

~~~powershell
.\native\Desktop\build.ps1
.\DEKOY.exe
~~~

The default build also builds the separate native player. Close DEKOY and its player before rebuilding. Use -ShellOnly to skip compiling the standalone browser player. Both modes compile the embedded player. The script reuses the player's checksum-verified LLVM/MinGW toolchain, downloads the pinned WebView2 SDK from NuGet, checks its SHA-256 digest and generates a Windows icon from the existing DEKOY mark. The loader DLL and its license are copied beside DEKOY.exe. Build outputs are ignored by Git.

Keep DEKOY.exe, WebView2Loader.dll, libmpv-2.dll, their licenses and the project files together. The development build uses the local Node.js installation.

## Embedded playback

Picture in Picture temporarily detaches the same playback HWND as an independent topmost window. The shell retains its handle for shutdown and recovery, and uses child membership to decide when to hide WebView2. Returning reattaches the surface without restarting libmpv. Run `node tests/cache-resume.mjs` with `DEKOY_EMBEDDED_TEST=1`, `DEKOY_TEST_CINEMA=1` and `DEKOY_TEST_PIP=1` for the private loopback handoff test.

The shell compiles the same player engine as the standalone build with DEKOY_EMBEDDED defined. The DXGI swap chain and Direct2D controls target a Win32 child in DEKOY.exe. The shell hides WebView2 during playback and restores the same page and window placement on return. F11 changes the host window. Escape dismisses menus, leaves fullscreen or returns to browsing. The back control returns directly. Closing DEKOY tears down the renderer before the shell exits.

Node retains source resolution, session ownership and control validation. The desktop-player.cjs adapter uses the local service's inherited pipes. After READY, a single byte starts each session (0 for the file picker, 1 for an existing length-prefixed source record). ASCII controls follow. The shell returns the usual JSON lines and sends DONE or FAILED after teardown. The shell polls for new sessions only while idle. Media paths and signed URLs stay out of WebView2 and process arguments.

## Using the app

Start Dekoy.cmd opens DEKOY.exe when available. Run `"Start Dekoy.cmd" --browser` in Command Prompt for the previous browser experience. F11 toggles shell fullscreen. Launching the desktop app again focuses the existing window.

The desktop shell owns a hidden instance of serve.cjs on 127.0.0.1:4180. The regular browser launcher still uses 4178. The shell waits for a readiness signal from its child before navigating. If port 4180 is busy it reports an error instead of opening another service. A Windows job closes the shell's Node process when the shell exits. The shell limits top-level navigation to its origin and sends user-initiated HTTPS popups to the default browser. Embedded trailer frames remain in WebView2.

WebView2 stores the desktop profile under %LOCALAPPDATA%\Dekoy\WebView2. The desktop and browser profiles store their libraries separately. Settings no longer displays library import or export controls.

## Startup and recovery

WebView2 initialization runs alongside Node startup. Navigation waits for both the WebView and the inherited READY signal. The shell loads libmpv from its own directory after choosing or resolving a video. The desktop linker generates delay imports from the verified DLL exports. The standalone player still links normally.

The shell requests the lower WebView2 memory target while minimized or showing native video, leaving progress and controls active. The renderer checks the top-level window before presenting and combines queued frame updates. Each AniList memory cache retains up to 40 entries and an estimated 4 MiB of serialized UTF-16 keys and data. This budget excludes object overhead. The local TVmaze episode data loads on first use. Keep the bundled ID set in episode-source.js synchronized with episodes-data.js.

After a local service exit or WebView2 browser or renderer failure, the shell returns to the library. An interrupted session ends before its handles are released. Users can resume from their last saved checkpoint. The shell allows one recovery per component per minute. A second failure during the cooldown or an initial service bind failure shows an error. A fatal crash of DEKOY.exe itself still requires relaunching the app.

## Tests

With Playwright Core available to Node, close the desktop shell and run these commands from the root.

~~~powershell
.\native\DekoyPlayer\dependencies.ps1 -Tests
node tests/desktop.cjs
node tests/desktop.cjs --live
node tests/desktop.cjs --benchmark
node tests/desktop.cjs --recovery
~~~

The benchmark reports three launches using a temporary profile and disabled remote name resolution. The first launch uses a fresh profile. Timings include process startup. Heap measurements cover JavaScript after garbage collection and exclude native and GPU allocations. Run on an idle system to compare builds. The recovery test intentionally terminates the test shell’s own Node process and crashes the disposable WebView renderer, then checks library persistence and playback.

The test launches the actual executable with a temporary WebView2 test profile, an ephemeral debugging port and generated silent MP4 and MKV clips. It checks the child window’s process ID, visibility, style and bounds, native input, fullscreen, episode navigation, persistence and shutdown. Normal launches do not enable debugging. The live option also checks AniList and trailer playback and depends on service availability. Run tests/bridge.cjs, tests/progress.cjs and tests/sources.cjs for the browser and native playback regressions. The player guide covers the prerequisites for those tests.
