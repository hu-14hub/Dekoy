# DEKOY

DEKOY is a Windows anime browser and video player. Browse the AniList catalog, save titles to My List, and pick up where you left off in the built-in mpv player. Your list and watch progress stay on your device.

[Latest release](https://github.com/hu-14hub/Dekoy/releases/latest) · [Build from source](#build-from-source) · [Playback shortcuts](#playback-shortcuts) · [Technical reference](TECHNICAL.md)

## Get started

1. On Windows 10 or 11 x64, download the Windows installer from [GitHub Releases](https://github.com/hu-14hub/Dekoy/releases). Run it and open **DEKOY Desktop** from Start.
2. Open **Browse** to search by title or filter by genre, season, year, format, and status. Select a title to see its episodes, characters, and related shows.
3. To play your own video, open Details, focus **Play** or **Resume**, and press **Shift+F10**. Select **Choose local file**, close the menu, then activate the button to pick an MP4 or MKV.

AniList supplies catalog information. DEKOY includes no episodes. Playback depends on your [media sources](#episode-media-sources). This guide describes the current `main` branch. Packaged releases may differ.

## Watching a series

- **Start an episode.** Click an episode card once, or highlight it and press Enter or Space. The main button shows **Play**, **Resume**, or **Next Up** based on your progress.
- **Jump through a long series.** For more than 50 episodes, choose a range or press **/** in the episode list, enter a number, and select **Go**. **Current** takes you back to your episode. Jumping alone does not start playback.
- **Continue watching.** Choose a Home **Continue Watching** card or select **Resume** on the Home banner or in Profile. DEKOY opens Details and starts playback automatically. Closing the player returns you to Details.
- **Clear Watch History** under **Settings → Home & library** resets the current profile’s watch history, Continue Watching, completion status, resume positions and viewing statistics after confirmation. Stop playback first. My List, weekly goal target, settings, local videos and stream cache stay intact. Guest resets stay local. Account resets sync when connected. Previously exported files are unchanged.
- **Review your progress.** Profile shows watch history, viewing activity, weekly goals, and series progress. Use **Edit Profile** to change your name, avatar, or banner.

On launch, the DEKOY logo moves into the sidebar as Home appears. Press a key or click to skip the opening. DEKOY also respects reduced motion.

## Episode media sources

| Source | How to use it |
| --- | --- |
| Local library | Put an MP4 or MKV in `%USERPROFILE%\Videos\Dekoy\<AniList ID>\<episode number>.mkv` or use the same path ending in `.mp4`. For example, `%USERPROFILE%\Videos\Dekoy\154587\1.mkv` maps to the first episode of Frieren. |
| Configured files and streams | Add entries to `%LOCALAPPDATA%\Dekoy\sources.json` for local paths, direct HTTPS media, HLS, or DASH. See the [example configuration](TECHNICAL.md#resume-and-autoplay). |
| Smart Stream | In **Settings → Smart Stream**, choose which of TsukiHime, AnimeTosho, Nyaa, nekoBT, and AniRena to check. Use **Shift+F10** on the playback button to choose a source or start over. |

**Smart Stream uses peer-to-peer transfers.** Other peers can see your IP address and receive pieces of the video. Use it only for material you have permission to share. Keep private URLs and credentials out of the repository.

Smart Stream compares verified transfer speed with the episode bitrate when duration is known. It prioritizes upcoming video and can switch to another release at your current position if playback stalls. Keep **Settings → Storage & network → Startup buffer** on **Automatic** for adaptive buffering, or choose a fixed duration.

**Preload next episode** is off by default. Turn it on under **Storage & network** to let DEKOY use P2P for the start of the next episode during the final 90 seconds. On Windows, preloading requires an unmetered connection and enough buffered video. With a download limit, DEKOY waits for the current file to finish downloading. The episode page shows when the next episode is ready. Stop playback to discard the preload.

If you see **No playable source found**, expand **Details** to check the failure counts. A release with no connected peers may become available later. If no episode matches, check the season and episode number or choose a local file. Select **Retry** to refresh sources.

## Playback shortcuts

The Cinema Player has centered playback controls, 10-second skips, a seek bar, and menus for audio, subtitles, speed, and Anime4K.

Select **Picture in Picture** beside fullscreen to float the video above other windows. Drag the video to move it or drag an edge to resize it. Move the pointer over the video to show playback controls. The return button or **Esc** restores the player, **F11** opens fullscreen, and **×** stops playback. Use **C**, **H** and **G** for subtitles, Cinematic HDR and Anime4K while watching.

DEKOY’s Anime4K 2.0 adds compression cleanup, adaptive sharpening, halo control and gradient smoothing. Automatic starts at Balanced for native-size or enlarged video and adjusts quality to GPU load. Choose Off for the original picture. Cinematic HDR 2.2 reduces extra sharpening when Anime4K is active.

In **Settings → Video quality**, drag the Picture preview divider or use the arrow keys to compare the original with your selected effects. **Full picture** shows the selected result alone. **Change scene** cycles through four offline samples. These are native SDR renders. Automatic previews Balanced because the live preset depends on GPU load.

Press **H** during playback to open **Video output**. Click **Cinematic HDR** or press **Enter** or **Space** to switch the effect on or off. Cinematic HDR 2.2 adjusts contrast and color separation as scenes change, brightening upper midtones while protecting warm skin tones and bright highlights. You can leave Windows HDR off. In that case the blue **HDR** indicator means the effect is on and the actual output reads **Cinematic SDR**. Off restores normal playback. DEKOY remembers your choice.

| Key | Action |
| --- | --- |
| Space or K | Play or pause |
| F11 | Toggle fullscreen |
| Esc | Dismiss a menu, leave fullscreen, or return to Details |
| C | Choose a subtitle track or open subtitle settings |
| L | Load a local subtitle file |
| [ and ] | Shift subtitles earlier or later by 100 ms |
| Backspace | Reset subtitle timing |
| F5 | Cycle Anime4K modes |
| D | Toggle playback statistics |

**Arabic AutoSync** uses a hidden reference track or local speech detection to adjust timing during playback. Automatic mode can follow gradual drift and changes between scenes. Switching audio tracks starts a fresh timing check. If the evidence conflicts, use **C → Subtitle settings → AutoSync → Analyze again** or adjust the delay manually. Your original subtitle files stay unchanged.

Use **Settings → Subtitle providers** to configure Arabic subtitle searches and manage provider keys. For timing adjustments, see the [native player guide](native/DekoyPlayer/README.md#subtitle-settings).

## Settings

Use the gear in the sidebar to search all twelve sections. Changes save locally. Signed-in desktop users also sync settings across devices. Provider API keys stay on each device. **Reset section** restores that section’s defaults. Manage provider keys separately under **Subtitle providers**.

- **Account** and **Library backup** manage desktop sign-in, library sync, and manual export and import.
- **Home & library** controls the start page, banner, first row, card details, saved list order and episode completion threshold.
- **Playback**, **Video quality** and **Audio & subtitles** set defaults for the next video. Opening and ending controls require chapter or episode timing data. Cinematic HDR can enhance SDR without changing Windows HDR. Styled subtitles can retain their own formatting.
- **Appearance** controls spoilers, title language, launch animation and motion. **Keyboard shortcuts** lists Cinema Player controls.
- **Notifications** uses My List and AniList schedules for in-app reminders and upcoming sequels while DEKOY is open. Release times and sequel information depend on catalog availability.
- **Smart Stream** and **Subtitle providers** manage source selection and providers. **Storage & network** manages the shared cache limit, cache clearing, download limits, startup buffering and metered autoplay. Smart Stream keeps verified video pieces on this device after playback stops and closes its peer connections. When the same release is available again, DEKOY checks those pieces and reuses them. Resume follows your saved position and **Rewind on resume** setting.
- **Clear cache** removes cached artwork, metadata and video without erasing watch history. Active videos are cleared when their sessions close. **Clear cache on exit** also applies to Smart Stream. When space runs low, older unused releases are evicted first. Temporary files for active playback can require additional disk space.

## Build from source

For a Windows x64 development build, install Git, Node.js 22 or newer with npm, and the WebView2 Evergreen Runtime. Run these commands in PowerShell with `curl` and `tar` available. The first build downloads the native toolchain and dependencies.

```powershell
git clone https://github.com/hu-14hub/Dekoy.git
cd Dekoy
.\streaming\dependencies.ps1
.\native\Desktop\build.ps1
.\DEKOY.exe
```

Close DEKOY before rebuilding. See the [desktop guide](native/Desktop/README.md) for runtime files and local storage, or the [packaging guide](native/Packaging/README.md) to build an installer.

### Browser mode

Open `index.html` for catalog browsing, or run `node serve.cjs --open` from the project folder for a local HTTP session with trailer support. Keep the terminal open. Episode playback requires the local service and native player. Browser mode opens video in a separate window. Desktop, browser, and file-based sessions can have separate saved lists and progress.

### Verification

Run `node tests/client.cjs` for offline client checks. With Microsoft Edge and Playwright Core installed, run `node tests/series-page.cjs` to check Details, episode navigation, and playback actions with a simulated player.

The [technical reference](TECHNICAL.md) covers source selection, playback recovery, subtitles, data flow, and additional tests. Review the network requirements before running live or public P2P tests.

## Data and credits

Catalog metadata comes from [AniList](https://anilist.co/). Episode mapping uses [AniZip](https://api.ani.zip/) and [TVmaze](https://www.tvmaze.com/api#licensing). The adapted TVmaze episode data is distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). See [episode sources and attribution](TECHNICAL.md#episode-browser), [artwork credits](art/sources.md), [logo sources](logos/sources.md), and the [font license](OFL.txt).
