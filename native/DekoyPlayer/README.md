# Dekoy Player · Phase 3

Standalone Windows x64 C++20 player for trusted local MP4 and MKV files. No changes to the Node server, launcher, catalog, or application UI are required.

## Build and run

Open PowerShell in this directory on Windows 10 1703 or later or Windows 11 with a D3D11-capable GPU, curl.exe and tar.exe. The first build downloads a portable compiler and libmpv. Allow several GB for extraction. No global PATH changes are needed.

```powershell
.\build.ps1
.\build\bin\DekoyPlayer.exe "C:\Videos\Example.mp4"
.\build\bin\DekoyPlayer.exe --software "C:\Videos\Example.mkv"
```

Keep libmpv-2.dll beside the executable. You can also drop one file on the executable in Explorer. Use F11, Alt+Enter, or a double-click for borderless fullscreen on the current monitor. Escape restores the previous window or closes the player when windowed. Playback ends at EOF.

## Rendering

- The Win32 thread owns a D3D11 device, the immediate context and a two-buffer DXGI flip-discard swap chain. The libmpv D3D11 Render API writes to the BGRA8 SDR back buffer. There is no per-frame CPU copy during normal playback.
- The update callback only posts a message. The window thread consumes updates, lets libmpv schedule the frame, calls `Present(1, 0)` and reports the swap. A separate C++ thread handles client events and samples the current position. These threads share neither a command queue with Node nor a browser surface.
- Resizing releases the old render target before `ResizeBuffers`. Minimized windows consume pending frames without presenting. Restoring or repainting requests a redraw.
- D3D11VA is preferred. `--software` disables hardware decoding while preserving GPU rendering. A D3D11 GPU remains required.
- On a recognized DXGI device loss, the player tears down the session and tries once to rebuild it from the latest sampled playback position. A second failure is reported. The render context is released before the mpv handle.

## Verification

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
