# Dekoy Player · Phase 2

Standalone Windows x64 C++20 playback foundation. The Node server, launcher, UI, catalog and provider integrations are independent of this executable. No installation or global PATH changes are needed.

## Build and run

Use PowerShell in this directory on Windows 10 1703 or later or Windows 11, with curl.exe and tar.exe available. The first build needs internet access and several GB of free disk space for the portable toolchain.

```powershell
.\build.ps1
.\build\bin\DekoyPlayer.exe "C:\Videos\Example.mp4"
.\build\bin\DekoyPlayer.exe --software "C:\Videos\Example.mkv"
```

You can also drop one local MP4 or MKV onto the executable in Explorer. Keep libmpv-2.dll alongside the executable. The window closes at end of playback. Use its close button to stop early. Use trusted local media. There is no remote source resolver, playlist UI or sandbox.

## Implementation

The Win32 thread creates a resizable, per-monitor DPI-aware parent window and supplies its handle to libmpv through `wid`. The built-in GPU video output owns the child surface. No custom renderer or application bridge is involved. The wakeup callback posts a window message, and the UI thread drains pending mpv events. The player handle is destroyed before the parent window. Hardware decoding uses `auto-safe`. The software switch disables hardware decoding while retaining GPU presentation.

## Verification

```powershell
.\test.ps1
# Alternatively, use six seconds of an existing H.264/AAC sample
.\test.ps1 -Sample "C:\Videos\Example.mp4"
```

The default test creates synthetic H.264 video with an AAC tone and remuxes it into Matroska. It exercises MP4, MKV, forced software decoding, Unicode paths, missing media and corrupt media. Each run has a 25-second timeout. Test mode hides the window and mutes the player without changing system volume. It requires a functional video device and audio endpoint. A pass requires EOF, a configured video output, a real audio output, advancing playback time, at least eight A/V clock samples and peak sampled drift under 150 ms. This measures engine behavior, not perceived lip sync or displayed pixel quality.

## Build inputs

`dependencies.ps1` downloads versioned x64 archives and verifies SHA-256 before extraction. All tools, media and binaries stay in the ignored `build` folder. For a clean rebuild use a fresh build directory.

- [libmpv 0.42.0 LGPL](https://github.com/mpv-player/mpv/releases/tag/v0.42.0) with matching headers and import library. The build copies the LGPL license beside the DLL.
- [LLVM-MinGW 20261215 UCRT](https://github.com/mstorsjo/llvm-mingw/releases/tag/20261215) for Clang and Win32 headers.
- [FFmpeg 9.1 essentials](https://github.com/GyanD/codexffmpeg/releases/tag/9.1) for test fixtures only.

This is a local development build. Review third-party notices and redistribution requirements before packaging.
