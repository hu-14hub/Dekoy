# Dekoy Player · Phase 9

Standalone Windows x64 C++20 player for trusted local MP4 and MKV files. Supports standalone operation and a private session launched by the local Dekoy server.

## Build and run

Open PowerShell in this directory on Windows 10 1703 or later or Windows 11 with a D3D11-capable GPU, curl.exe and tar.exe. The first build downloads a portable compiler and libmpv. Allow several GB for extraction. No global PATH changes are needed.

```powershell
.\build.ps1
.\build\bin\DekoyPlayer.exe "C:\Videos\Example.mp4"
.\build\bin\DekoyPlayer.exe --software "C:\Videos\Example.mkv"
```

Keep libmpv-2.dll beside the executable. You can also drop one file on the executable in Explorer. Use F11, Alt+Enter, or a double-click for borderless fullscreen on the current monitor. Escape restores the previous window or closes the player when windowed. Playback ends at EOF.

## Playback controls

Click the video to toggle playback or double-click for fullscreen. On wide windows the video output, Anime4K and stats panels open at the upper right. Chapter breaks and the buffer appear on timeline hover. The Cinema overlay places play/pause and 10-second jumps in the center. Episode navigation, volume, speed, audio, captions and fullscreen sit below the blue timeline. Use the upper-right X to leave playback.

Move the pointer to show the controls. They fade out after three seconds during playback and stay visible while paused, buffering, dragging, navigating with Tab or choosing a setting. Click or drag the timeline to seek on media with a known, seekable duration. Dragging previews the timestamp and releasing seeks. DEKOY remembers the last player volume across all episodes and restarts on this device. Windows volume is unchanged.

The desktop and standalone players read `%LOCALAPPDATA%\Dekoy\player-volume.ini` before mpv initializes. Only the volume level is saved, including zero. Mute remains a separate session control. Run `node tests/player-volume.cjs` from the repository root after building the playback fixtures to test fresh player sessions with an isolated preference file.

| Key | Action |
| --- | --- |
| Space or K | Play or pause |
| Left / Right | Skip 10 seconds back or forward |
| Up / Down or mouse wheel | Change volume |
| M | Mute or unmute |
| L | Add a local SRT, WebVTT, ASS or SSA file |
| [ / ] | Show subtitles 100 ms earlier / later |
| Backspace | Reset subtitle timing |
| I | Skip an active opening or ending |
| X | Cancel this episode’s countdown |
| P / N | Previous or next episode when available through Dekoy |
| A / C / S | Open audio tracks, subtitles or speed (0.5× to 2×) |
| Up / Down, Home / End, Enter | Navigate and select a menu item |
| Tab / Shift+Tab, Enter | Focus and activate controls |
| F, F11 or Alt+Enter | Toggle fullscreen |
| Escape | Dismiss menu or focus, leave fullscreen, then close |

### Subtitle settings

Open **C → Subtitle settings**. Use Up and Down to highlight an option, Left and Right to adjust it, and Enter to open the language list. Escape returns to the previous menu. The mouse wheel scrolls long lists. Reset appearance & sync is at the bottom.

- Drop one subtitle on the native window or use **Add subtitle file**. Open a trusted local file. The picker accepts .srt, .vtt, .ass and .ssa files. Local playback also enables mpv's exact sidecar matching, for example Episode.mkv with Episode.en.srt. Network playback does not scan for sidecars. Manually loaded paths stay inside the current native process.
- The preferred language uses metadata on the tracks, including two- and three-letter language codes. Automatic prefers embedded Arabic dialogue and otherwise keeps the mpv selection. Arabic tags include ar, ara and regional variants. For missing or undetermined tags, DEKOY checks the title for Arabic labels such as العربية or Arabic. It avoids prioritizing forced, signs-only and song tracks in Automatic mode. Choosing Arabic explicitly also allows a partial Arabic track when no full track is identified. A manual selection or Off takes priority for the current playback. Changing the language applies it to a matching track when available. Detection uses metadata, so unlabeled or incorrectly tagged tracks may require manual selection.
- Adjust font, size, color, outline, background and position. ASS and SSA use mpv's libass renderer and embedded fonts. Original preserves authored styles. Changing any appearance control switches to Custom immediately. Custom strips ASS/SSA formatting, including fixed positions and karaoke, so text follows your controls. Switch back to Original to restore authored styling. The scaled preview shows the current line or a sample during gaps, with the selected font, color, outline, background and placement. Its layout can differ from the video. Sync and language changes leave the style mode alone. Bitmap subtitles cannot be restyled like text.
- A positive sync offset shows text later. Timing resets for the next playback session. Appearance and language are saved in %LOCALAPPDATA%\Dekoy\subtitles.ini. Reset appearance & sync keeps the language preference.
- The native UI test uses a separate settings file under build and checks Unicode drag-and-drop, duplicate selection, decoded SRT, VTT, SSA and ASS text, timing in both directions, style changes, language selection and reset.

The menus use the tracks libmpv reports for the current source. Select Off under subtitles to disable them. Text subtitles move up while the controls are visible. Image subtitles and explicitly positioned captions may retain their own placement.

Direct2D and DirectWrite are Windows components. canvas.h binds a Direct2D target to the existing DXGI back buffer and releases it before resize. overlay.h handles layout and Win32 input. controls.h exchanges queued commands and playback snapshots with the mpv client thread. The overlay draws after video rendering and before Present. Episode navigation uses the private bridge.

## Rendering

- The Win32 thread owns a D3D11 device, the immediate context and a two-buffer DXGI flip-discard swap chain. SDR renders directly to the BGRA8 back buffer. HDR uses an intermediate FP16 texture and a linear scRGB FP16 swap chain. There is no per-frame CPU copy during normal playback.
- The update callback only posts a message. The window thread consumes updates, lets libmpv schedule the frame, calls `Present(1, 0)` and reports the swap. A separate C++ thread handles client events and samples the current position. Only the client thread reads playback commands. It posts fullscreen changes to the window thread.
- Resizing releases the old render target before `ResizeBuffers`. Minimized windows consume pending frames without presenting. Restoring or repainting requests a redraw.
- D3D11VA is preferred. `--software` disables hardware decoding while preserving GPU rendering. A D3D11 GPU remains required.
- On a recognized DXGI device loss, the player tears down the session and tries once to rebuild it from the latest sampled playback position. A second failure is reported. The render context is released before the mpv handle.

## HDR output

Press **H** or select the SDR/HDR button beside Anime4K. The button shows blue **HDR** when Cinematic HDR is on and white **SDR** when it is off. The menu shows the source transfer, display state and actual output. DEKOY saves the selection in %LOCALAPPDATA%\Dekoy\video.ini.

The only control is **Cinematic HDR**. Click the row or press Enter or Space to toggle it.

- **Off** (default) leaves SDR video unchanged.
- **On** runs Cinematic HDR 2.2 on SDR video. With Windows HDR off the shader targets the SDR range directly and the menu reports **Cinematic SDR**. On HDR desktops the shader maps the graded image to scRGB and limits highlights according to the display peak, up to 640 nits.

The GPU samples a 64 × 36 grid, reduces it to 16 × 9 tiles and smooths exposure in two alternating single-pixel textures. Large brightness cuts take effect on their first frame. If the previous scene returns after a single flash frame, the shader restores its filtered exposure. Only fresh video frames advance the filter. Local contrast tapers at edges, with extra protection when Anime4K is active. The final pass adds midtone contrast and selective brightness before gamut limiting, limits saturation for warm and vivid colors, and smooths flat gradients with fixed spatial dithering on SDR. These operations precede the player overlay. No normal playback frame is read back to the CPU.

Both states preserve native PQ and HLG playback on HDR desktops and use mpv tone mapping on SDR desktops. The previous Cinematic setting (HDR=3) loads as On. All other values load as Off (HDR=0 on save).

Windows controls HDR independently. Moving between monitors or changing Windows HDR rechecks the output during playback. Unsupported displays use SDR. The HDR path converts PQ BT.2020 to linear scRGB for Windows composition, with highlight roll-off based on the display peak. It does not pass dynamic metadata through to a TV.

Run ./test-hdr.ps1 after building. The hidden test window simulates display capabilities while exercising actual decoding, shaders and GPU surface readback. Also run ./test-ui.ps1 for live mode switching. Validate physical brightness, color and monitor switching separately on an HDR display.

## Integration bridge

From the repository root, start `node serve.cjs --open`, open Details, focus Play or Resume and press **Shift+F10** to select **Choose local file**. Close the menu and activate the button. Windows handles file selection. The browser receives no file paths. The default standalone command line still works.

- The server spawns the fixed local executable with `--bridge` and inherited stdin/stdout pipes. The executable opens a Windows file picker. No public mpv socket or general command interface is enabled.
- Each input line contains stop or one of pause, seek, volume, mute, navigation and fullscreen followed by a numeric value. Flags use 0 or 1. Seek uses absolute seconds and volume ranges from 0 to 100. The native client samples mpv about every 110 ms. Output is one versioned JSON snapshot per line, with diagnostics on stderr.
- The browser uses a per-launch random session identifier and same-origin JSON POST requests to /player. The server checks the host, origin, session owner, command and bounds. One local player may be active. These checks protect against cross-site browser requests. Local processes running under the same account are trusted.
- Closing Profile keeps playback active. Closing or reloading the owner tab requests stop. The server expires abandoned sessions after two minutes without requests, detects missing state after 15 seconds of loading or playback and allows three seconds for graceful shutdown. Losing the stdin pipe also stops the player.
- Run `node tests/bridge.cjs` from the repository root after the default native tests, with Playwright Core and Edge available. The harness starts an ephemeral loopback server and launches the real player hidden and muted with `--bridge-test` and a local fixture instead of the interactive picker. This mode cannot be chosen over HTTP.

## Episode playback

The Node resolver in media-sources.cjs loads the private [episode library configuration](../../README.md#episode-media-sources). The sources and play requests use a numeric AniList ID and episode number. Play also requires a per-server source ID bound to that episode. Browser mode uses the standalone --bridge-source process. The [desktop shell](../Desktop/README.md) runs this same player inside DEKOY.exe through a private pipe adapter. Before the Phase 4 control lines, it writes a four-byte little-endian length and the exact UTF-8 media location. The native player reads that frame separately, so paths and signed URLs never appear in command-line arguments. Stream windows use a generic title. TLS verification is enabled for network playback. Non-seekable media reports zero duration to disable seeking.

cues.h reads named chapters (OP, ED, Intro, Outro, Opening, Ending and Japanese equivalents) on file load. Each segment ends at the next chapter or, for a final ending, at the video duration. The bridge accepts bounded intro/outro time pairs in seconds, countdown enablement and a per-session cancel-next flag. Snapshots include skip, skipEnd and countdown. A canceled countdown followed by natural EOF reports completed so watch history advances without autoplay. The native prompts stay available as transport controls fade.

The prepare action uses the same validated source as play and queues a pause with the media frame so the app can restore playback settings and seek before resuming. The navigation mask enables previous (1), next (2) or both (3). Selecting a native episode control closes the current session with a previous or next result. The browser resolves the adjacent episode through the server. Closing the window normally never requests autoplay.

After building and installing the test dependencies, run the following from the repository root.

~~~powershell
.\native\DekoyPlayer\dependencies.ps1 -Tests
node tests/sources.cjs
node tests/progress.cjs
.\native\DekoyPlayer\test-ui.ps1
node tests/cues.cjs
node tests/cues.cjs --live
~~~

The cues test reuses the chaptered MKV generated by test-ui.ps1. It uses deterministic timing responses by default. The optional --live run checks current AniZip and AniSkip results and requires internet access and matching One Piece episode 892 timings.

The suite uses an isolated test configuration, FFmpeg fixtures, Edge, an ephemeral loopback media server, and --bridge-source-test for hidden muted playback. It exercises real MP4, MKV, direct HTTP, HLS and DASH playback. No production library entries are written.

## Verification

Run ` .\test-ui.ps1 ` for a hidden-window check using a generated MKV with two silent audio tracks and an embedded subtitle. Pass -Sample with a local video path to reuse its video stream. The test builds a separate PlayerUITest.exe, sends Win32 input and checks real playback state, track selection, speed, seeking, fullscreen, resize, auto-hide and keyboard close. The regular hardware and frame pacing tests measure the renderer with the overlay disabled.

```powershell
.\test.ps1 -RequireHardware
.\test.ps1 -Sample "C:\Videos\Example.mp4"
```

The default suite generates H.264/AAC 720p30 MP4 and MKV fixtures and 1080p24 and 1080p60 pacing clips. It also checks software decoding, Unicode paths, a missing file and corrupt media. `-RequireHardware` requires D3D11VA on automatic runs. With `-Sample` the suite instead uses the first six seconds of a compatible local file.

The hidden, muted tests check EOF, video and audio output, clock progress, at least eight A/V samples and peak sampled drift under 150 ms. Frame intervals are measured with a monotonic clock after DXGI Present returns on mpv frame updates. The smoke check requires 20 intervals, median between 0.5 and 1.5 frame periods, and p95 below two periods. These figures measure presentation calls, not physical display scanout or perceived synchronization.

The extra `--test-window` run simulates a DXGI reset, checks resumed playback, resizes the window, enters fullscreen with F11 and restores it with Escape. It verifies monitor and restored bounds, buffer resizing, and changing pixel hashes via two GPU readbacks of the moving pattern. No system GPU reset is performed.

For a visible check, play a file, resize while playing, minimize and restore, and toggle fullscreen on each attached monitor. Verify aspect ratio, orientation, movement and audio by observation.

## Build inputs

`dependencies.ps1` verifies SHA-256 before extraction. Build outputs, tools and fixtures stay in the ignored `build` directory.

- [libmpv 0.42.0 LGPL](https://github.com/mpv-player/mpv/releases/tag/v0.42.0) with matching headers and import library. The build copies the LGPL license beside the DLL.
- [LLVM-MinGW 20261215 UCRT](https://github.com/mstorsjo/llvm-mingw/releases/tag/20261215) for Clang and Win32 headers.
- [FFmpeg 9.1 essentials](https://github.com/GyanD/codexffmpeg/releases/tag/9.1) for test fixtures only.

This is a local development build. Review third-party notices and redistribution requirements before packaging.

## Phase 17.4 — Anime4K player settings

The development desktop and standalone player share the libmpv D3D11 path.
Set DEKOY_ANIME4K=1 in the launching process before starting a fresh player.
For example, from native/DekoyPlayer in PowerShell:

~~~powershell
$env:DEKOY_ANIME4K='1'
& .\build\bin\DekoyPlayer.exe '..\..\sample.mp4'
~~~

Unset the variable or use 0 to retain original rendering. No global mpv configuration is loaded.
The desktop development build reads native/DekoyPlayer/Anime4K relative to DEKOY.exe.
The standalone build copies Anime4K beside the player. Starting with 0.17.6 the installer also copies Anime4K beside DEKOY.exe.
Missing or empty files disable the entire chain before initialization.

The nine unmodified MIT-licensed files in Anime4K retain their copyright notices.
Source: [Anime4K v4.0.1](https://github.com/bloc97/Anime4K/releases/tag/v4.0.1),
Anime4K_v4.0.zip SHA-256 139CD282086457C5ADC79CAF7B75B8B825091D71C9B54958C18745FEA62D7ED7.
DEKOY’s Anime4K 2.0 adds Dekoy_Refine.glsl alongside the upstream shaders.
Its MAIN hook reduces compression noise before Clamp Highlights and Restore CNN.
Upscale CNN x2 runs only when both axes exceed 1.2×. The OUTPUT hook limits
overshoot, sharpens moderate edges and smooths flat gradients. Warm-color and
edge masks protect fine facial features. Cinematic HDR 2.2 reduces its own
detail boost when the chain is active.
Click the gear beside Audio or press G to open the frosted Anime4K menu.
A checkmark indicates the applied preset. A dot under the gear indicates enhancement is on.
Choose a row with the mouse or use Up/Down, Home/End and Enter or Space.
Escape dismisses the menu without selecting. Use Tab or Shift+Tab to focus the gear
and Enter to open it. Scroll the wheel to navigate in short windows.
F5 cycles the following modes while the video has focus. Ctrl with a number-row key
selects a preset directly. These shortcuts also work with the menu open.

| Key | DEKOY_ANIME4K | CNN size |
| --- | --- | --- |
| Ctrl+0 | Off | No shaders |
| Ctrl+1 | Performance | S |
| Ctrl+2 | Balanced | M |
| Ctrl+3 | Quality | L |
| Ctrl+4 | Ultra | VL |
| Ctrl+5 | Automatic | Adaptive, including Off |

Automatic is opt-in. Select it with G and End then Enter, Ctrl+5, F5 in sequence,
or set DEKOY_ANIME4K=Automatic before launch. The checkmark stays on Automatic
and the menu header shows the effective tier. Selecting a manual tier ends adaptation.

The controller compares the video's display dimensions with the current DXGI
surface, respecting letterboxing and waiting for stable dimensions after resizing.
Downscaling below 99% uses Off. Native playback and upscaling start at Balanced. For
small increases (up to 1.2x) or sources above 1080p the ceiling is Balanced.
Larger increases below 1.5x, sources above 720p, or playback above 50 fps
are capped at Quality. Other upscaling can reach Ultra.

When enhancement can apply, Automatic samples new frames at most once per 70 ms,
outside the presentation wait and overlay draw. It polls completed queries
without blocking. The client compares render time to the source frame budget
adjusted for speed. After settling, 12 low-cost observations below 32% of
budget allow a one-tier increase. Three accumulated high-cost observations
above 78% or polls with new frame drops lower the tier and inhibit upgrades
for about 12 seconds. Seeking, pausing and buffering clear the trend.
Missing timings never promote a tier. An unavailable shader chain limits
Automatic to lower tiers for the current selection.


Names are case insensitive. The original environment value 1 still means Balanced.
Changes replace the shader list on the running MPV instance. They last for that playback
session, including renderer recovery. A new session uses the environment default.
Missing files during a switch leave the previous chain active.
First use can briefly stall presentation while D3D11 compiles a new shader chain.
MPV caches compiled shaders under %LOCALAPPDATA%\Dekoy\shader-cache when writable.

The upscaler's own
condition requires both output dimensions to exceed 1.2 times the input.
The display size and source file remain unchanged.

After build.ps1, run .\test-anime4k.ps1 -Sample <local H.264/AAC MP4 path>
to compare D3D11 samples of a repeated frame with shaders off and on, then
cycle the live player through every preset and check that Off restores the original frame.
The script also runs adaptive policy assertions, measures real GPU samples during Automatic playback and exercises the playback suite with shaders enabled. Omit -Sample for generated clips.
The configured flag alone cannot prove GPU execution. Frame readback runs only in test mode.

To test live switching in the embedded development build, close other DEKOY instances
and run node tests/desktop.cjs --anime4k from the repository root with Playwright Core
available. The test uses its own local library and WebView2 profile.

Run .\test-ui.ps1 from native/DekoyPlayer for the native control tests, including
paused selection and keyboard shortcuts. The center Play/Pause button has a white circle and a dark icon that stays dark on hover. Other Cinema controls change from white to light blue without backgrounds. Open menus stay highlighted. Cinema menus use subtle dividers, plain shortcut labels and blue selection checks. Subtitle tracks separate language and track details when space permits. The Direct2D menu samples only its own
backdrop before drawing the controls. If the blur resources cannot be created,
a dark panel keeps the menu readable.

## Phase 17.5 — playback statistics

The Cinema statistics cards use right-aligned values, blue mode and quality labels, and a blue download progress bar. They sit side by side on short windows.

Click Stats or press D during local or streamed playback. D toggles the panel
and Escape dismisses it. Opening a settings menu temporarily hides the panel.

- The playback stats header shows the effective Anime4K tier, including the choice made by Automatic.
- Dimensions show encoded video size and DXGI output surface size in pixels.
- Source FPS comes from mpv. Presented FPS counts new successful video presentations
  over approximately one second, excluding redraws, repeats and occluded presents.
  Playback speed can make the two rates differ.
- GPU time is a smoothed D3D11 render sample in milliseconds before the overlay
  and presentation wait. Dropped frames use mpv's frame-drop-count.
- Codec, current hardware decoder or software decoding, and signed A/V sync
  in milliseconds come from mpv. A dash means unavailable or inactive.
- Smart Stream also displays release, peer, speed, buffer and provider information.
  In very short windows a skip or countdown prompt takes priority over this second panel.

Stats-only GPU timing is limited to one query per 200 ms. Automatic and Stats share
the timer. Without Stats, manual modes and Automatic at native or smaller output
skip timestamp queries. Extra mpv statistics are read at most once per 450 ms
while enabled. The renderer refreshes its track snapshot only after publication.

Run test-ui.ps1 for native Stats checks, test-anime4k.ps1 for playback and adaptive
tests, and node tests/desktop.cjs --anime4k for embedded switching with Stats open.
The native UI test uses a controlled transfer fixture alongside real video playback.
