# DEKOY technical reference

[Return to the README](README.md)

These development notes include earlier implementation phases. For current installation and playback instructions, start with the README.

## Settings integration

The Settings dialog mounts a shadow root from `settings.js` and `settings.css`. Named slots preserve the player transport, provider controls, and credential UI. The shared `settings-schema.js` defines the portable controls and their valid values for the renderer and Node. The allowlisted values in `dekoy:settings:v1` use the existing autoplay, AutoSync and provider stores as authoritative when available. The local player endpoint serializes native preference changes with AutoSync writes. `player-preferences.cjs` maps only known fields to video.ini and subtitles.ini. The embedded and standalone players read these settings at startup. Rebuild both after changing native preference behavior.

`settings-services.js` handles in-app reminders and communicates with `artwork-worker.js`. The worker caches readable image responses, tracks their byte sizes, and evicts the oldest entries first. The local playback-cache action assigns Smart Stream the remaining byte budget after artwork and transient AniList metadata. Clear cache covers all three. Smart Stream download and startup options travel with the selected episode and are checked before release discovery.

Use `node tests/settings.cjs`, `node tests/settings-studio.cjs`, and `node tests/desktop.cjs --player-settings` with the app closed. These use disposable profiles. The desktop test verifies that the chosen seek interval reaches the native player.

## Windows desktop

For a standalone Windows x64 installation, run the installer from "dist" and open **DEKOY Desktop** from Start. See the [packaging guide](native/Packaging/README.md) for building, verifying, repairing and uninstalling the package.

Run **DEKOY.exe** from the project folder, or use **Start Dekoy.cmd**. To build from source, run `.\native\Desktop\build.ps1` in PowerShell. The C++20 Win32 shell hosts the existing interface in WebView2 and starts its own local Node service. DEKOY.exe renders MPV video and controls directly in its window. Press F11 for fullscreen or use the player’s back button to return to the library.

See the [desktop guide](native/Desktop/README.md) for requirements, tests and local data storage.

## Smart Stream connection scheduling

The player service owns one network runtime. It can retain one empty public WebTorrent client for five minutes after a completed DHT announce and torrent removal. Idle routing traffic is possible. In-flight announces, private sessions, explicitly configured tracker sessions and loopback-only playback do not enter the pool. Existing tracker and DHT discovery run concurrently when configured. WebTorrent negotiates incoming PEX on eligible wires. No new tracker endpoints are supplied. A bare hash cannot signal privacy in advance. If metadata reveals a private flag after public discovery started, stop that attempt.

The adapter in `streaming/peer-network.mjs` uses WebTorrent 3.0.21 internals. Recheck these on upgrades. Outbound admission starts at 12 per candidate, can rise to 24 then 40 if stalled, targets 16 with useful peers and limits preloads to six, sharing 64 slots. Lower targets do not disconnect productive peers. Silent handshakes get a shorter deadline only with alternatives. First-piece selection, a preferred useful wire and verified-piece wakeups complement the rolling windows. Healthy automatic startup can target three seconds instead of four. Manual targets remain unchanged.

Run `node --test tests/peer-network.mjs` for isolated discovery, pooling, queue and handshake checks. Set `DEKOY_STOCK_HANDSHAKE=1` for the stock two-slot control. The silent endpoint test admitted a queued alternative after 25,023 ms stock and 3,015 ms tuned. This is a constrained socket test, not playback startup.

Run `node tests/stream-benchmark.mjs` on an unlocked desktop with the native player built. Uses generated MP4, private TCP, fixed release metadata, cold piece caches and four playback seconds per successful run. Timings are per preparation attempt, including any wait before activating a preload. First frame is estimated from the native successful presentation timestamp. Rebuffer time samples native cache starvation after presentation.

Local medians in milliseconds over three runs per speed, instrumented baseline → tuned. No public swarm or provider timing is represented.

| Peer | First wire | First verified | Playable | First frame | Rebuffer |
|---|---:|---:|---:|---:|---:|
| Uncapped | 34 → 35 | 38 → 39 | 210 → 207 | 582 → 565 | 0 → 0 |
| 320 KiB/s | 35 → 36 | 248 → 198 | 2910 → 2800 | 3195 → 3086 | 0 → 0 |

One unavailable run per version timed out at 9078 → 9012 ms.

## Smart Stream 2.0

Playback starts with the first usable mapped results, or an eligible cache hint, while indexers continue in parallel. The rolling selector merges later provider evidence by v1 hash, skips excluded swarms and cancels outstanding lookups once a winner is retained. A title without a safe episode map can still require waiting for the other providers. The metadata endpoint returns the full search.

The optional match file lives beside cached torrent info. It counts toward the cache limit and is removed with the torrent. It records the last selected file and episode for that hash. Disabled sources and a different requested resolution invalidate the shortcut. The engine rechecks the actual metadata, pieces, episode and file before use. Recent provider latency and matches, group results and torrent performance influence ranking locally. Up to 512 observations decay with a four-hour half-life and expire after a day. A failed swarm is deprioritized for one minute. The latest 16 observations can survive restart with a retained match. No performance data goes to the account.

Run `node --test --test-concurrency=1 tests/smart-stream-v2.mjs tests/release-selector.mjs tests/smart-stream.mjs tests/cache-resume.mjs tests/one-click.mjs` with the native player built. With DEKOY_BENCH_ANIRENA=all, `node tests/stream-benchmark.mjs fast slow delayed unavailable` adds a 2.5-second indexer delay case. CPU time and resident memory are for the Node process including the local seeder, excluding the native child.

## Desktop playback verification (Phase 16.6)

Smart Stream ranks verified candidates by sustained throughput relative to estimated media bitrate, then by the existing score within each tier. Automatic startup targets roughly 2–10 seconds, bounded by 16 MiB and one eighth of the file. In automatic mode, speed variability and recent low samples can raise the refill target to 30 seconds within the byte limits. Reading uses rolling high-priority windows of approximately 30–90 seconds, capped at 64 MiB. Seeking cancels the old read and preserves verified data.

Native snapshots report demuxer cache duration and buffering. After 2 seconds of starvation, 2.5 seconds of predicted depletion or 6 seconds of low cache and insufficient delivery, the service can probe another release while the original keeps playing. A proactive switch requires a buffered replacement with at least 20% headroom and a verified header duration within 1.5 seconds of the current duration. This cannot identify every edit. On a restart, the service restores position, speed, volume, pause, mute and fullscreen state and requests unambiguous matching audio and subtitle languages. The three-attempt limit still applies.

An optional next-episode request holds one buffered prefix. The next session must match the previous owner token, episode, providers and streaming preferences to reuse it. Stop, cancellation, loss of headroom and timeouts discard speculative work. Run `node --test tests/smart-stream.mjs` with the built player and FFmpeg fixtures to verify preload reuse, cleanup and recovery from a throttled loopback peer.

Close DEKOY Desktop and use a checkout with the desktop build, streaming dependencies, FFmpeg and playwright-core available. Run these tests separately because the shell uses a single instance.

- Run node --test tests/release-selector.mjs to exercise verified headers and the 750 ms grace period. Once a strong candidate is ready, pending metadata and slow initial reads stop after that grace period. Competitors already sampling verified data finish normally.
- Set DEKOY_EMBEDDED_TEST=1 for node --test tests/progressive.mjs to run private MP4 and MKV swarms. One provider starts offline. After forward and backward seeks, the test disconnects the active seeder and makes the alternate provider available for automatic recovery. It checks the provider change, playback position, pause, stop and empty session directory.
- Only with permission to share ERASED Episode 1, run node tests/desktop.cjs --public-erased. This explicit public P2P test exposes your IP and can upload pieces. It opens a temporary WebView2 profile, starts the episode from the UI, reports startup and transfer measurements, verifies libmpv in the desktop process, seeks to 90 and 5 seconds, then checks for new session directories after Stop. The normal desktop test and --live do not enable public P2P.

The public run depends on current peer availability. Its times include discovery and buffering, and seek measurements include at least half a second of playback beyond the target. A provider label indicates where the torrent was indexed. Outages and peer loss are exercised separately on private swarms.

## Episode recovery

When the merged episode feed has at most two releases, Smart Stream also checks AnimeTosho season batches by AniDB anime ID and title aliases. Larger feeds can fall back to batches after failed probes, within the remaining 60-candidate budget. Missing provider file lists fall back to another provider for the same hash and ultimately to WebTorrent metadata. The player still requires one matching file and a verified container header.

For a standalone special with no mapping, the server checks AniList for a single parent. A unique AniZip special must match both the title and premiere date. DEKOY checks the release and file titles again before playback. A verified Episode 00 prologue shifts the episode browser and AniZip lookup together. Numeric season, split-season and absolute episode labels are handled separately.

Run `node --test tests/episode-recovery.mjs` for offline checks. The optional `node tests/desktop.cjs --public-flagged` test uses a temporary profile and public torrents. It exposes the public IP to peers and may upload pieces. Append space-separated AniList IDs to limit the run. It reports missing sources as failures, checks both seek directions and verifies session cleanup.

## Smart Stream providers and live statistics (Phase 18.6)

Open **Settings → Smart Stream** to select providers. TsukiHime, AnimeTosho, Nyaa, nekoBT and AniRena start enabled. Keep one or more checked, or choose **Enable all** to restore automatic selection. Changes are saved immediately in the current browser or desktop profile. Disabled providers are excluded from discovery, expanded lookups and retries. If the only selected provider fails, enable another and retry.

Press **D** during playback to show the native Stats panel. The episode page also displays live download progress while playing or paused. Rates, peers and download progress describe the selected torrent. Multiple provider names mean those indexes listed the same torrent.

The local player accepts an optional providers array on releases, torrent and torrent-prepare. Use unique IDs from tsukihime, animetosho, nyaa, nekobt and anirena. Omitting the array enables all configured providers. Empty and invalid selections are rejected before discovery.

Smart Stream uses the same combined lookup for new episodes, retries, resume and episode navigation. If one provider is unavailable, selection continues with the remaining results. With multiple providers and room in the first probe group, the selector includes a candidate from each when possible. Verified delivery determines the winning release. After a buffering failure, player rejection or transfer interruption, up to two replacement attempts exclude the previously selected torrent hashes across all enabled indexes.

The loading meter, status tooltip and optional native Stats panel identify the indexes that listed the selected torrent. State responses include provider, partial discovery status, and fresh seeders, leechers and trackerSource when available. Counts remain unknown when missing or expired. The bridge negotiates extended transfer statistics with providerUI and retains the original transfer command for older builds.

Rebuild using native/Desktop/build.ps1. Run node --test tests/one-click.mjs for automatic cross-provider recovery. Set DEKOY_EMBEDDED_TEST=1 and run node --test tests/progressive.mjs with the desktop app closed to test the embedded player with a restricted provider pair and a shared listing. These tests use controlled metadata, generated video and private TCP peers.

## Cinematic loading and playback statistics

Smart stream keeps the episode artwork visible while finding releases and connecting. Once a file is selected, the meter reports contiguous verified bytes against the adaptive startup target. The percentage describes startup readiness, not the entire download. Cancel stops the request. Retry attempts are identified in the status.

During native torrent playback, click **Stats** or press **D** to toggle the overlay. Escape dismisses it. It shows the release group when supplied, decoded video height, connected peers, download speed, file download percentage and seconds of cached media when MPV reports them. Peer counts include partial peers. No seed count is inferred. The overlay stays visible when transport controls fade. Local files and direct URLs retain their standard controls.

Rebuild with `native/Desktop/build.ps1` to enable native statistics. The Node bridge sends bounded transfer records at most twice per second only after the player advertises support. Run `native/DekoyPlayer/test-ui.ps1` to exercise keyboard and mouse controls.

## Playback validation and tuning (Phase 15.6)

Run `node tests/tsukihime.cjs --live` to check discovery and episode matching against current One Piece, Frieren and Cowboy Bebop file manifests. This only requests metadata. For isolated playback, run `node --test --test-timeout=90000 tests/one-click.mjs tests/progressive.mjs tests/release-selector.mjs tests/torrent-engine.mjs` with the prerequisites below. No public peers are contacted by these tests.

After a fully covered candidate finishes downloading or verifies at least 512 KiB/s, remaining candidates have 750 ms to fetch metadata. Already connected candidates that have metadata finish sampling under their original deadlines. The engine allows 12 seconds with neither peers nor new verified data when all peers disconnect. Connected transfers retain their 45-second stall limit. The one-click test removes a seeder, compares the recovered position with the saved checkpoint, seeks both ways during download and checks temporary files and private HTTP listeners after stop.

## One-click episode playback (Phase 15.5)

In the desktop app, activate an episode card with a click, Enter or Space to start Smart stream. Opening the episode list and using arrow keys or range controls only previews the episode. Use the source menu and Play button for local files and configured streams. P2P exposes your IP to peers and can upload pieces. Only stream content you have permission to share.

The player bridge accepts an episode identity via torrent or torrent-prepare (paused for resume). It reports Finding best release, Connecting to peers, Buffering and Playing. Hover over the playback status for available release and transfer statistics. Stop cancels discovery or playback. Closing the dialog during initial loading cancels preparation. A rejected file, failed buffer or interrupted session can trigger up to two replacements. Each attempt excludes previously selected hashes and uses the same session owner. Discovery errors and exhausted candidates return control to the source menu. Navigation and autoplay keep the current playback mode.

For a source checkout, restore streaming dependencies as described below. Installer builds also require npm, Windows x64 Node.js, curl and tar. Run node --test tests/one-click.mjs with playwright-core, Edge, the native test player and FFmpeg installed. It uses controlled TsukiHime replies, a deliberately broken MP4 and a generated video on a private TCP swarm. Run node tests/tsukihime.cjs --live separately for production API validation.

## Four-provider discovery (Phase 18.4)

The session-checked POST /player action **releases** queries TsukiHime, AnimeTosho, Nyaa, nekoBT and AniRena in parallel. AnimeTosho, Nyaa and AniRena share AniZip and AniList request queues. Nyaa uses DNS over HTTPS for RSS and nekoBT resolves AniList IDs to its own media and episode IDs. The request body is {"v":1,"action":"releases","value":{"aniId":21234,"episode":1}}. The releases action only returns metadata. The torrent and torrent-prepare actions use the same discovery service to start playback.

Node callers can reuse createMultiProvider() from streaming/multi-provider.cjs and call discover({aniId,episode},{signal}). streaming/animetosho-discovery.cjs requests up to 100 episode records and checks both AniDB IDs. Only v1 hashes are supported. Season-zero releases explicitly labeled S00E are excluded for positive regular episodes. Provider labels and reported tracker counts do not establish playability.

AniRena uses public /rss?cat=anime&q= searches and UUID-matched .torrent enclosures from www.anirena.com. No credentials are needed. Search uses up to two title aliases and an episode-specific retry for a capped first feed. Verify title, episode and actual files before passing a v1 hash to the existing selector. Skip private, v2-only, ambiguous and malformed entries. Hybrid torrents use their v1 data. RSS does not establish swarm health or subtitle availability.

The adapter has a six-second deadline and three-second HTTP timeout. It checks up to two metadata files per normal search or four on expansion, capped at 20 per rolling minute per client. Separate bounded RSS and metadata caches default to five minutes and six hours, subject to response cache directives. Both respect a shared cooldown. AniRena participates in the same progressive playback queue as the other providers. The releases endpoint waits for the bounded lookup. Native providerUI 3 adds bit 16. Legacy all-four settings enable all five, while custom subsets and versioned opt-outs survive reloads.

Run `node --test tests/anirena.mjs tests/multi-provider.cjs tests/release-selector.mjs` offline. Set DEKOY_BENCH_ANIRENA to all, only or fallback before running `node tests/stream-benchmark.mjs fast` for local five-provider, isolated AniRena or failed-primary tests. Leave it unset for the four-provider control. The local fixture serves generated torrent metadata in memory with public peer discovery disabled.

Results preserve provider order (TsukiHime, AnimeTosho, Nyaa, nekoBT, AniRena) regardless of response timing. Explicit provider fixtures replace the default set. The service merges matching lowercase info hashes, retains providerIds, combines language lists and fills missing group, size and file count. anime.id is reserved for TsukiHime and anime.nekobtId identifies the nekoBT record. AniZip numbering takes priority over nekoBT numbering. Tracker timestamps are in milliseconds. The HTTP response omits hashes and raw provider links. The anime object can lack TsukiHime fields when only AnimeTosho succeeds.

Each entry in providers reports status and either scanned, accepted and truncated or retryAt. The combined total counts unique candidates returned. duplicates counts repeated hashes among accepted inputs. scanned counts raw input rows. truncated signals that more rows may exist. Initial discovery has a shared 25-second deadline. Optional AnimeTosho batch recovery has a separate deadline. A single failure sets partial and retains the successful response, even if empty. If all providers fail, the endpoint returns an error and forwards applicable retry timing. Caller cancellation stops all lookups.

Run node tests/multi-provider.cjs offline or node tests/multi-provider.cjs --live to check public metadata through the local endpoint. No swarm or playback is started by these checks.

## Episode mapping (Phase 16.2)

The standalone Node service in streaming/episode-mapping.cjs resolves an AniList media ID through [AniZip](https://api.ani.zip/mappings?anilist_id=21234). Reuse one mapper to share the bounded JSON cache, retries, rate limits and concurrent requests across episodes of a title. The cached index contains identifiers and numbering only. No API key or new package is required.

```js
const {createEpisodeMapping}=require('./streaming/episode-mapping.cjs')
const mapper=createEpisodeMapping()
async function inspectEpisode(signal){
 const anime=await mapper.mapAnime(21234,{signal}) // {aniId:21234, aid:11292}
 const episode=await mapper.mapEpisode({aniId:21234,episode:1},{signal})
 return {anime,episode} // episode.eid is 174146
}
```

The result preserves the requested aniId and episode, and includes the AniDB anime ID (aid), episode ID (eid), AniZip episode key (key) and optional absoluteEpisode (null if unavailable). Pass numbering alongside signal to choose a mode.

- local (default) uses the exact AniZip key. Use 892 for One Piece episode 892 and 1 for a single-episode movie. Explicit special keys such as S1 are separate from regular episodes. Zero only matches an actual 0 key.
- absolute looks up a unique absoluteEpisodeNumber among regular episodes. For AniList 20958, absolute 26 and local 1 both resolve to AniDB episode 186176.
- zero-based converts a zero-based list index to a one-based key. Use only when the caller knows how its list is numbered.

Invalid requests throw RangeError. Missing mappings return a rejected promise with status 404, conflicting identities within the episode table use 409 and malformed responses or mismatched AniList IDs use 502. No title guessing or automatic numbering fallback occurs.

Run node tests/episode-mapping.cjs offline or node tests/episode-mapping.cjs --live for AniZip checks and an independent AnimeTosho metadata comparison. This phase does not connect the mapper to release selection or playback.

## AnimeTosho JSON client (Phase 16.1)

This standalone Node client reads [AnimeTosho feed metadata](https://animetosho.net/about) from https://feed.animetosho.net/json. It requires no API key. It does not map AniList IDs, participate in Smart Stream selection, or fetch files or links from the response. Keep returned records on the server.

Create one client per service to share request pacing, cache and cooldown across callers.

```js
const {createClient}=require('./streaming/animetosho-client.cjs')
const client=createClient()
async function inspect(signal){
 const rows=await client.episode(174146,{signal}) // AniDB episode ID
 const series=await client.anime(11292,{limit:3,signal}) // AniDB anime ID
 const detail=await client.torrent(242720,{signal}) // AnimeTosho record ID
 return {rows,series,detail}
}
```

List limits are optional integers from 1 to 100. Each call reads one feed response. Empty arrays are valid. The client rejects unexpected IDs and responses over 4 MiB. Treat returned provider fields as untrusted metadata.

The shared transport in streaming/json-client.cjs keeps separate state per client. Concurrent equal requests share work and return independent copies. Cancelling the last caller cancels the fetch. The in-memory cache holds at most 128 responses and 8 MiB of JSON. It honors no-store, no-cache, max-age and Age, with a 60-second default and a five-minute cap.

DEKOY spaces AnimeTosho request starts at least one second apart and allows 24 pending keys. Each attempt has a 12-second timeout. Network failures and 5xx responses get up to two retries after one and two seconds. HTTP 429 and 503 with Retry-After suspend new network calls until the indicated time. A 429 without a usable delay defaults to 60 seconds. ProviderError exposes status and retryAt (Unix milliseconds, zero when no cooldown applies). Cached reads remain available.

Run node tests/animetosho.cjs for offline checks or node tests/animetosho.cjs --live to include public metadata requests. Run node tests/tsukihime.cjs for existing provider regression checks.

## TsukiHime release discovery (Phase 15.1)

The Node service provides an explicit metadata lookup through the existing session-checked POST /player interface. Send JSON {"v":1,"action":"releases","value":{"aniId":21,"episode":892}} with the same origin and X-Dekoy-Session UUID as other player actions. The UI does not request releases automatically. No API key or additional dependency is required.

The [TsukiHime API](https://tsukihime.org/api-docs) maps the AniList ID to an internal anime ID. The provider queries the exact displayed episode number, including zero and absolute arc numbers. It validates the anime and episode identity on each page. The default limit is five pages of 100 rows. The response reports the provider total, scanned rows, truncation flag and deduplicated release metadata. A missing mapping returns 404. An empty episode returns 200 with an empty list.

Discovery excludes failed records, adult entries, clear mini-anime mismatches and rows without valid 40-character info hashes. A processing state such as skipped describes indexing, not file availability. Neither a completed status nor a name proves the episode is playable. The Node-only files method returns file metadata by release ID after matching the hash. No links, attachments or NZBs are followed. Hashes stay on the service side. This stage does not contact torrent peers or change existing source selection.

The client spaces request starts by 450 ms, shares concurrent lookups and caches validated responses in memory using HTTP freshness, capped at five minutes, 128 entries and 8 MiB of response payloads. It retries transient failures once, limits each attempt to eight seconds and applies a 25-second discovery deadline. HTTP 429 triggers a shared Retry-After cooldown (60 seconds by default). Disconnecting cancels unshared work.

Run node tests/tsukihime.cjs for offline checks or add --live for public API and loopback integration tests. Live counts vary with provider indexing.

## WebTorrent engine (Phase 15.2)

The Node-only engine in streaming/torrent-engine.mjs is independent of browsing and playback. Only an explicit torrent action starts peer discovery. Installer builds from Phase 15.5 include the streaming runtime. Run these commands from the checkout with Windows x64 Node.js 22 or newer, npm, curl and tar.

~~~powershell
.\streaming\dependencies.ps1
.\native\DekoyPlayer\dependencies.ps1 -Tests
node --test --test-timeout=60000 tests/torrent-engine.mjs
~~~

The dependency script installs the isolated lockfile with npm lifecycle scripts disabled and verifies the Windows node-datachannel prebuild. The tests generate their own media with FFmpeg and transfer real pieces over loopback TCP using direct peers and a temporary HTTP tracker. No public swarm is required.

Use one createTorrentEngine() instance per service. Pass a trusted release record containing a v1 infoHash to engine.open(release, {signal}). Opening a public torrent can disclose your IP address and upload pieces. Use only content you are authorized to share. Public mode enables DHT and accepts explicitly configured trackers. No trackers are configured by default. The tests use discovery:false to disable DHT, bind TCP to loopback, and use only local peers and trackers. Web seeds, automatic port mapping, LAN discovery and uTP are off.

- Await session.ready for indexed file metadata. Always treat names and paths as untrusted display metadata. Use session.select(index) once to start the selected file. Adjacent files may share boundary pieces.
- session.read(start,end) returns a Node stream with inclusive byte offsets. A new read replaces the prior reader and prioritizes the requested pieces. Consume it or destroy it. session.stats(offset) reports connected peers, download bytes per second, file bytes downloaded including partial pieces, and contiguous verified bytes from that offset.
- Await session.stop() in a finally block and engine.close() on shutdown. session.done resolves with reason and cleanupError. A session remains available after a range finishes so another read can seek. Default limits are four sessions, 30 seconds for metadata, 45 seconds without verified progress and 120 seconds without consumer activity. Numbered temporary files live under the OS temporary directory in Dekoy-Torrents. The next engine startup checks abandoned session folders when opening a torrent.
- npm audit flags the transitive ip dependency ([GHSA-2p57-rm9w-gvfp](https://github.com/advisories/GHSA-2p57-rm9w-gvfp)). The installed tracker uses ip.toString in its UDP server parser. DEKOY does not start a UDP tracker server or rely on ip.isPublic. Recheck dependencies before distribution.

## Smart release selector (Phase 15.3)

The Node-only selectRelease function in streaming/release-selector.mjs accepts the shared torrent engine, a server-side discovery result and optional settings. Use only torrents you have permission to share. Discovery itself never starts a probe. The call below opens peer connections and may upload pieces. The selector returns its chosen session to the progressive playback layer below.

~~~js
const result = await discovery.discover({aniId, episode}, {signal})
const choice = await selectRelease(engine, result, {
  season, signal, preferences: {resolution:1080, audio:'ja', subtitles:'ar', durationSeconds}
})
try {
  console.log(choice.file.name, choice.points, choice.live)
} finally {
  await choice.session.stop()
}
~~~

### Four-provider smart selection (Phase 18.5)

Pass the Node result from createMultiProvider().discover(value) to selectRelease(engine, result, options) to evaluate merged candidates. Use rankCandidates(result.releases, preferences) for metadata ordering alone. All providers use the same score. Provider IDs, initial score, tracker source and measured score breakdown are recorded on successful probes. Metadata orders initial probes. Vacancies are filled as failures arrive, within the same connection and attempt limits.

Startup time runs from opening the probe to receiving a verified media header. After the header, connection continuity measures the fraction of samples with connected peers. Contributors are connected wires with recent payload traffic. Only verified selected-file bytes count toward throughput. The score blends the full transfer average (25%) with the post-header rate capped at that average (75%). Incomplete files with no further download progress over a sample of at least one second are rejected. A completed file earns full delivery points even if peers leave. Tests use real loopback swarms with generated media and controlled provider entries. Set DEKOY_LIVE_METADATA=1 when running tests/release-selector.mjs to also rank live provider metadata without joining public swarms.

For split seasons, Smart Stream carries AniZip season, episode and unique absolute numbers into filename matching. Season-tagged files use the mapped season and episode. Part or cour labels allow local numbering. Regular episodes exclude OVA, OAD, recap and season-zero extras.

When the regular episode key matches the first-season episode, Smart Stream and subtitle lookup discard a conflicting absolute filename alias. Explicit absolute lookups still use the original index. Run `node tests/episode-mapping.cjs` for mapping and subtitle regressions and `node tests/autosync-torrent.mjs --episodes` with the desktop closed for two private multi-file playback tests.

The selector deduplicates by info hash and ranks metadata before opening at most four sessions in parallel. Each round favors a representative from each available provider before filling remaining slots by rank. A shared hash represents all its providers. It considers up to 60 candidates by default. Idle probes can stop at four seconds with alternatives. An isolated torrent still gets nine seconds. Connected or metadata-ready probes get up to 27 seconds total by default (configurable via maxProbeMs). The default transfer sample starts after the header and lasts 1.5 seconds unless the file completes or the probe deadline expires. The player shows batch progress and summarizes rejection reasons. Cancel with AbortSignal. Failed and losing sessions are stopped. Keep the chosen session for the consumer and stop it on completion. Each attempt records measured values or a rejection reason.

The episode matcher accepts explicit season/episode tags, filenames with episode numbers and zero-based specials. Pass season when known and absoluteEpisode only with a confirmed numbering map. Multiple matches, conflicting season markers and missing numbers in series files are rejected. Movie mode accepts a single eligible video. Filename evidence is heuristic. The probe checks verified opening bytes for an EBML or MP4 family signature. It does not decode tracks or guarantee that a filename is accurate.

| Factor | Maximum points |
| --- | ---: |
| Verified bytes per second relative to estimated media rate | 25 |
| Recent payload contributors, connection continuity, startup time and connected peers | 20 |
| Advertised and verified piece coverage plus contiguous startup bytes | 15 |
| Proximity to target vertical resolution | 15 |
| Preferred audio and subtitle languages | 15 |
| Local performance history | 5 |
| Codec compatibility | 2 |
| Selected file size | 1 |
| Fresh tracker seeder and leecher counts | 2 |

Full observed piece coverage is required. A peer advertisement cannot guarantee eventual delivery. The selector favors a fresh WebTorrent tracker announce, including a zero-seed report. Otherwise it uses a timestamped provider observation at 75% confidence. Confidence falls linearly to zero over five minutes. Unknown, stale, invalid or future counts add no points. Observations are never summed. No extra trackers or scrapes are enabled. The throughput reference defaults to 1 MiB/s when duration is unknown. Codec and quality hints come from filenames and release names. Use preferences.codecs for an allowed list of known codec labels and preferences.maxBytes for a hard file size limit. Unknown codec labels get a lower score.

Run node --test --test-timeout=60000 tests/release-selector.mjs after the engine setup above. The test uses generated video and an isolated HTTP tracker with real TCP peers. It requires no public torrents.

### Arabic-aware release scoring (Phase 19.2)

Automatic and Arabic preferences favor Arabic dialogue subtitles across TsukiHime, AnimeTosho, Nyaa, nekoBT and AniRena. An explicit language preference overrides the default. Discovery combines subtitle metadata and alternate release names for duplicate torrents. The selected episode's language list takes priority over batch metadata.

Smart Stream checks the verified startup buffer (up to 64 KiB) for a complete Matroska track table or MP4 movie box. Embedded Arabic dialogue receives the highest subtitle score, followed by provider listings and explicit title hints. Forced or signs-only tracks receive reduced credit. Missing or incomplete headers leave the existing evidence intact. This check requires no extra reads. A playable release without Arabic can still win when alternatives are unavailable or too slow.

Run **node tests/desktop.cjs --public-arabic** for an opt-in desktop playback test with a temporary profile. This contacts public peers, exposes your IP and may upload pieces. Use only with content you are authorized to share.

## Progressive MPV playback (Phase 15.4)

With streaming dependencies installed in the source checkout, send the existing authenticated local player request with action "torrent" and value {"aniId":21,"episode":892}. This is an explicit P2P operation for releases you are authorized to share. It can disclose your IP and upload pieces. The action accepts only the episode identity.

Node starts discovery and live selection asynchronously. Poll state with the owning session token. During transfer the response includes a transfer object reporting bytes downloaded, file length, connected peers, bytes per second, HTTP request count, contiguous bytes available at the HTTP cursor and the current buffering target. These are transport metrics, not MPV's decoded frame cache. The standard pause, seek and stop commands remain available. Stop can also cancel preparation.

The selected file has a temporary 127.0.0.1 listener on a random port and a private 256-bit token path. Only the native player receives the URL. GET and HEAD support one inclusive byte range, including suffix and open-ended requests. Invalid and multipart ranges return 416. A seek replaces the previous reader and marks the requested pieces critical. Downloading the selected file continues in the background.

Automatic startup waits up to 20 seconds for contiguous verified data. Fixed startup buffers allow up to 90 seconds. On resume, the player sends a time fraction to prioritize the header and the estimated playback region. The native seek uses the saved timestamp with the configured rewind. MPV range requests refine the estimate. End of playback closes the listener, sockets and torrent session.

The local service shares one `streaming/playback-cache.mjs` manager across playback, preloading and recovery. Under `%LOCALAPPDATA%\Dekoy\PlaybackCache`, each v1 info hash owns its info dictionary and torrent-wide numeric piece files. Fresh provider results and the episode matcher still determine eligible sources and file offsets. WebTorrent rechecks the piece hashes on reopen. Probe data starts in temporary storage. The winning session retains verified pieces within the cache budget. Active sessions pin their entries until the last reader closes. Overflow stays temporary and can replace less useful pieces near shutdown to keep the header and playback region. Cache data stays outside profile sync and library backups.

Run `node --test tests/playback-cache.mjs tests/cache-resume.mjs tests/smart-stream.mjs` for private loopback tests covering process restart, corruption, source changes, byte limits, the Settings control, native resume, recovery and preload. With the desktop instance closed, set `DEKOY_EMBEDDED_TEST=1` for `node --test tests/cache-resume.mjs` to launch and restart DEKOY.exe using an isolated profile and the private fixture.

Run from the project root after building the native player and shell and restoring the dependencies above. Close any running desktop instance before the embedded test.

~~~powershell
node --test --test-timeout=90000 tests/progressive.mjs
$env:DEKOY_EMBEDDED_TEST='1'
try { node --test --test-timeout=90000 tests/progressive.mjs }
finally { Remove-Item Env:DEKOY_EMBEDDED_TEST }
~~~

The tests use generated 100-second silent videos, local-only peer connections and a temporary library profile. The embedded test preloads a local provider fixture in the test shell's Node child. Both modes use real WebTorrent transfers, the selector, the private HTTP listener and the native MPV playback clock. The standalone run also checks HTTP responses byte-for-byte.

## Browser mode

Open `index.html` directly in a current browser or serve this directory as a static site. No build, account, API key, OAuth token or client secret is needed. Public metadata comes from the [AniList GraphQL API](https://docs.anilist.co/). Allow HTTPS connections to graphql.anilist.co and images from AniList CDNs.

For trailers in browser mode on Windows, install Node.js and run `node serve.cjs --open`. Keep the terminal open while watching. Alternatively serve the site over HTTP or HTTPS. Direct file URLs lack the referrer YouTube requires. Browser storage is separate for each origin, so lists saved under file URLs stay there.

The details query requests AniList’s trailer site and ID. `trailer.js` shows Play Trailer for supported YouTube and Dailymotion IDs and loads the provider iframe only on click. Back or Escape returns to details. Availability and playback restrictions depend on the provider.

Search with `/`, move between cards or featured titles with the arrow keys, and close dialogs with Escape. Series and Movies support genre filters. Search also supports format, release season, year, status and sort order. Use Load more to fetch another 20 results.

## Windows local playback

In desktop mode, use the build above. For browser mode, build the [native player](native/DekoyPlayer/README.md) with PowerShell and run "Start Dekoy.cmd" --browser. In Details, focus Play or Resume, press **Shift+F10** and select **Choose local file**. Close the menu and activate the button to choose a trusted MP4 or MKV. Desktop mode shows native controls over the video. In browser mode the player opens in a separate window. Use the player controls to pause, resume, seek, change volume, mute, toggle fullscreen or stop. Navigation inside Dekoy keeps playback active. Reloading or closing the owning tab ends its session. Local playback requires the Node launcher. Trailers remain independent of episode playback.

## Episode media sources

Start Dekoy through the Windows launcher after building the Phase 9 native player. Choose **Watch Now**, then click an episode to play or resume it. To choose a different source first, highlight an episode with the arrow keys and press **Shift+F10** on Play or Resume. Pause, resume or stop from the episode browser. Use the native player for additional controls. Use **Previous** or **Next** during playback to switch directly to an adjacent episode with a configured source.

### Subtitles

Phase 19.1 adds embedded Arabic detection in the native player. **Automatic** prefers Arabic dialogue. Use **C → Subtitle settings → Preferred language** to choose a different language. This step does not download subtitles or adjust their timing.

Phase 19.3 adds automatic external Arabic subtitle discovery for Smart Stream, library videos and files selected from an episode. When Automatic or Arabic is selected and MPV finds no full Arabic track, DEKOY uses AniZip to map the AniList ID to an IMDb title and season/episode or movie. It queries the OpenSubtitles Stremio add-on with that identity and downloads matching Arabic SRT files from Stremio. These services can see your IP and the requested IDs. No video, local path or torrent hash is submitted. Opening an unidentified file from the profile skips lookup.

The player prefers matching release groups, preserves manual track choices and removes the temporary SRT on normal close. Missing mappings, network failures or absent subtitles leave playback running. Timing is unchanged. Use Sync for offsets between editions.

Run `node --test tests/arabic-subtitles.cjs` for offline checks or `node tests/desktop.cjs --external` for online subtitle playback with generated video. The optional `node tests/desktop.cjs --public-external` test restricts live discovery to releases listed without Arabic. This exposes your IP and may upload pieces. Use only with content you are authorized to share.

Phase 19.4 checks subtitle filenames and release names against mapped anime aliases, season and episode, including unique absolute episode numbers. Conflicting episode labels and duplicate download URLs are excluded. Matching CRC tags, release group, video source, resolution and codec help rank the remaining results locally. CRC tags are filename hints, not computed checksums. A missing result does not trigger a guess at another season. Automatic timing correction is outside this phase.

### Subtitle identity recovery (Phase 21.11)

When AniZip lacks a usable IMDb ID, Desktop tries TVmaze using the mapped TVDB series ID, then TMDB external IDs for a TV series or movie if TMDB_READ_TOKEN is configured in the service environment. Only the TMDB API receives that bearer token. Successful ID recoveries are cached for 30 days in %LOCALAPPDATA%/Dekoy/subtitle-id-cache.json (up to 512 mappings). No keys or subtitle text are stored in that cache.

Without a recovered IMDb ID, SubDL can search by TMDB ID directly. SubDL and SubSource also support title lookup with exact alias, year and media type checks. Series still require season and episode evidence. AnimeTosho can inspect up to 12 releases within the existing time and rate limits. Actual coverage depends on the providers and available subtitles.

Run **node --test tests/subtitle-identity.cjs** for isolated checks. The opt-in **node tests/desktop.cjs --public-akudama** streams Akudama Drive episode 1 in a temporary profile. Add **--season-packs** to test the same episode from batch releases. Optionally set DEKOY_TEST_PACK_GROUP to limit that test to a specific release group. Public peers see your IP and may receive uploads.

### Subtitle providers and manual selection (Phase 21.9)

Open **Profile → Subtitle providers** in DEKOY Desktop. Enable any combination of providers. Disabling all five stops external searches and leaves embedded subtitles and local imports available. Changes apply to the next lookup. They do not unload tracks already playing.

OpenSubtitles and AnimeTosho need no key. Use **Add key**, **Change key** or **Remove** for SubDL, SubSource and Wyzie. A saved key indicates encrypted storage, not a successful provider login. The Desktop service returns only key presence. Removing a key requires confirmation.

During episode playback press **C** for Subtitles. With automatic or Arabic preference and no embedded Arabic dialogue, DEKOY selects the highest-ranked match. Switch to any other provider-labelled Arabic track from the same search. Identical versions are grouped under their highest-ranked provider. When another language or embedded dialogue is playing, choose **Find Arabic subtitles**, then reopen Subtitles to pick a match. Each episode session runs at most one search. Local files opened without an episode identity still support **Add subtitle file** via **L**.

Run **node tests/desktop.cjs --subtitle-settings** for temporary-profile credential and preference checks. **node tests/desktop.cjs --multi-subtitles** also checks selection of a second distinct version, manual search with English active, and provider filtering.

### Arabic subtitles for split series

For a later season or a split episode range, DEKOY can check TVmaze for an alternate series listing. The lookup uses the public anime title and a shortened series title. It requires a unique matching animated show with an IMDb ID and a unique matching episode title within one day of the mapped air date. A cumulative episode alias also requires agreement between the independent episode order and the parent season episode, with no occupied slot at the alias.

The lookup is shared within one subtitle search. Existing enabled providers can retry a miss with verified numbering. AnimeTosho retains its AniDB checks and uses the alternate season and episode only for matching attachment labels. Arabic source hints affect probe order only. Conflicting season folders and ambiguous archives are rejected. The video selection and AutoSync clock do not use the fallback identities.

Run `node --test tests/multi-subtitles.cjs tests/animetosho-subtitles.cjs` for simulated catalog, archive and attachment regressions.

### AutoSync 2.0

The native matcher uses media seconds and adjusts MPV sub-delay only. The existing Automatic, Offset only, Off and manual controls still apply. The normal offset estimate checks coverage, duration agreement, median absolute deviation, agreement between halves and improvement over zero. A distinctive, fully supported offset of at least 500 ms can lock after five reference or six speech pairs. Smaller corrections need seven or more. Strong ordinary estimates use 140 ms and 230 ms thresholds respectively. Uncertain matches retain the more conservative thresholds. Timing is inferred from boundaries, not the meaning of dialogue.

The active audio ID invalidates the old automatic clock on a track switch. Reference scoring favors matching languages. When speech is available the initial reference is cross-checked in Automatic mode. A conflict over 550 ms drops automatic timing until reanalysis. Commentary is excluded from speech analysis when identified by title. The VAD model loads on demand. The diagnostic-only VAD test requests samples without a subtitle using DEKOY_VAD_PROBE.

Automatic mode indexes sidecar timing asynchronously, with a 4 MiB / 20,000 cue cap. It keeps per-segment drift and uses recent distinctive matches to recover after cuts. Stable window centers can establish small clock differences across longer intervals. All timing maps are session-local. Rendering and provider conversions are separate from this index.

Run `node tests/autosync-torrent.mjs` with DEKOY closed for generated MKVs in a private loopback swarm. The test uses temporary profiles, the desktop service and native player. It checks diagnosis, correction and retention after a seek. `--baseline` reports pre-upgrade timing without requiring the new error bounds. See also `node tests/desktop.cjs --audio-sync` for a simulated dub switch and `native/DekoyPlayer/test-ui.ps1` for the native matcher and UI tests.

### Provider Multi-Segment AutoSync (Phase 21.8)

In **Automatic** mode, the player indexes the selected Arabic SRT from SubDL, SubSource, Wyzie, AnimeTosho or OpenSubtitles. It ignores duplicate timestamp pairs in the timing index while preserving displayed text. The player compares cues with an eligible reference subtitle or, when unavailable, detected speech. Confirmed scene offsets are restored on seeks. If the first correction was learned later in the episode, earlier scenes can still calibrate independently.

Selecting another track clears the current timing map. Reselecting the downloaded track rebuilds its index. Manual timing takes precedence until automatic analysis is enabled again. The player state reports the number of indexed cues and stored segments under `autoSync`. Timing estimates require sufficient distinct dialogue and may take several lines to settle.

Run `node tests/desktop.cjs --multi-subtitles` for a generated video with a shifted reference, real Frieren subtitles, two timing regions, seeks, track reselection and manual controls. Individual tests use `--subdl-subtitles`, `--subsource-subtitles`, `--animetosho-subtitles`, `--opensubtitles` or `--wyzie-subtitles`. The separate `--wyzie-fixture` simulates Wyzie HTTP with real SubSource dialogue. The opt-in `node tests/desktop.cjs --public-provider-segments 154587` uses public P2P and injects two known shifts into the selected Arabic text in the test profile only. Peers can see your IP and may receive uploaded pieces.

### Smart Arabic subtitle selection (Phase 21.7)

For external Arabic dialogue, DEKOY compares the five providers on one scale. Episode and language filters still run first. Release evidence includes the selected AnimeTosho release ID, CRC tags in filenames, matching filenames, release groups, source, resolution and codec. A conflicting checksum tag or source lowers the score. All comparisons happen locally.

DEKOY measures the share of Arabic dialogue and letters and penalizes sparse or duplicated cues. A weak track can trigger another attempt within the three-candidate limit. These heuristics cannot assess translation accuracy or prove timing alignment. The highest scoring available track wins. Duplicate subtitles retain their strongest attribution. Equal scores use SubDL, SubSource, Wyzie, AnimeTosho and OpenSubtitles in that order. Embedded Arabic, manual selection and AutoSync behavior are unchanged.

Run `node --test tests/subtitle-selection.cjs tests/multi-subtitles.cjs` for offline checks. The optional `node tests/desktop.cjs --public-smart-subtitles 154587` uses a temporary profile with encrypted copies of the configured SubDL and SubSource keys. It streams a public Frieren release listed without Arabic and checks the selected track, visible dialogue, seeking and cleanup. Public P2P exposes your IP to peers and may upload pieces.

### Parallel Arabic subtitle discovery (Phase 21.6)

When the player requests external Arabic dialogue, DEKOY searches all eligible providers concurrently. SubDL, SubSource and Wyzie each require their own Windows-protected key. Missing keys skip those services. AnimeTosho uses AniDB episode IDs and OpenSubtitles uses IMDb. Each service can see requests even when a different service supplies the selected track. Parallel search may consume more provider quota.

AnimeTosho tries up to twelve distinct candidates and each other provider tries up to three in its own release order and contributes its selected Arabic subtitle. The backend collects results for up to 3.5 seconds after the first success, finishing earlier when all providers settle. The overall deadline remains 16 seconds. Failed searches and rate limits are isolated. Closing playback cancels outstanding work.

The backend groups identical timed subtitles across providers, ignoring cue numbering, whitespace, wrapping and Unicode composition. It retains the original text and contributing provider names. Different timings and translations stay separate. Playback attaches distinct ranked tracks and applies AutoSync to the selected track.

Run `node --test tests/multi-subtitles.cjs` for deterministic parallel search checks. With SubDL and SubSource keys configured, `node tests/desktop.cjs --multi-subtitles` tests live Frieren subtitles with a generated video and shifted reference in a temporary profile. The test copies only encrypted SubDL and SubSource keys and also queries the two keyless providers.

### Wyzie Arabic subtitles (Phase 21.5)

DEKOY skips Wyzie when the Windows key store has no `wyzie` server key. When configured, the backend calls [Wyzie search](https://docs.wyzie.io/subs/usage/direct) using the mapped IMDb ID and, for series, both season and episode. It requests Arabic text subtitles and excludes machine translations. Release names stay local.

Wyzie requires a key in the HTTPS search query. Keep request URLs out of diagnostics and proxy logs. DEKOY separates search caches by key and rejects redirects. Downloads use only the tokenized Wyzie /c/ link with SRT conversion. The adapter validates Arabic dialogue, removes styling and passes plain SRT to the existing player and AutoSync.

Run `node --test tests/wyzie.cjs` for offline checks. In a rebuilt development Desktop, `node tests/desktop.cjs --wyzie-fixture` simulates Wyzie HTTP using real Frieren subtitles retrieved with the configured SubSource key. It checks track attribution, seeking and reference correction on generated video. This does not verify authenticated Wyzie access. Use `node tests/desktop.cjs --wyzie-subtitles` for the live test with a configured Wyzie key. Both tests use temporary profiles.

### SubSource Arabic subtitles (Phase 21.4)

With a `subsource` key configured, DEKOY sends the mapped IMDb ID, type and season to the [official SubSource API](https://subsource.net/api-docs) using the X-API-Key header. It requests up to 100 Arabic listings by rating for the matched title. Episode numbers, release groups and other filename hints are compared locally. Up to three ZIPs are tried. Season packs require a unique matching episode inside the archive. SubSource and SubDL share the same in-memory ZIP limits, Arabic validation and plain SRT conversion. The resulting Arabic - SubSource track uses MPV and existing AutoSync settings.

Run `node --test tests/subsource.cjs tests/subdl.cjs` for offline checks. After rebuilding Desktop, `node tests/desktop.cjs --subsource-subtitles` copies only the encrypted SubSource key into a temporary profile, downloads real Frieren subtitles and verifies Arabic cues and a known reference offset with generated video.

### SubDL Arabic subtitles (Phase 21.3)

When the Windows key store has a `subdl` key and the player needs external Arabic dialogue, DEKOY tries [SubDL v2](https://subdl.com/developers) alongside other eligible providers. The overall deadline stays at 16 seconds. SubDL receives the IMDb ID, media type, Arabic language filter and mapped season and episode for series. Authentication uses the Authorization header. Release matching stays local.

DEKOY downloads ZIP archives from the API and reads one matching SRT, ASS, SSA or WebVTT file in memory. Season packs require an explicit episode match. Ambiguous matches, invalid checksums and unsupported files are skipped. The archive and individual subtitle are each limited to 4 MiB. The player shows Arabic - SubDL and uses the existing AutoSync settings.

Run `npm ci --prefix streaming` and `node --test tests/subdl.cjs` for offline checks. With a configured key and rebuilt Desktop, `node tests/desktop.cjs --subdl-subtitles` uses a temporary profile with a copy of the encrypted key, a live Frieren subtitle, generated video and a shifted reference track.

### AnimeTosho Arabic subtitles (Phase 21.2)

When MPV requests Arabic dialogue, DEKOY tries AnimeTosho for identified episodes. AniZip supplies AniDB anime and episode IDs. The player uses the selected release ID, filename, checksum tags, group, source, codec and resolution locally to prioritize up to three releases. An ambiguous file selection is skipped. Only individual subtitle attachments from AnimeTosho storage are downloaded. No torrent or video download is needed for subtitle lookup.

The service checks the Arabic track metadata, decompresses XZ in memory and converts standard ASS, SSA, WebVTT and SRT to plain UTF-8 SRT for MPV and Multi-Segment AutoSync. Styling and positioning are discarded. Unavailable, unsupported or invalid tracks are skipped. Providers can see your IP and the identifiers requested. API keys are unnecessary for this path.

Install streaming dependencies with `npm ci --prefix streaming`. Run `node --test tests/animetosho-subtitles.cjs` for offline checks. After building Desktop, `node tests/desktop.cjs --animetosho-subtitles` uses a live Frieren Arabic attachment, generated video and a shifted reference track in a temporary profile.

### Unified subtitle provider engine (Phase 21.1)

OpenSubtitles participates in parallel discovery with the lowest selection priority. It uses the existing Stremio endpoint without an API key. During playback DEKOY requests Arabic subtitles for a mapped title when no full Arabic track is available. A successful lookup uses the same temporary SRT and MPV AutoSync path as before.

The Node service registers adapters with `createSubtitleEngine` in `streaming/subtitle-engine.cjs`. An adapter supplies an ID and a factory receiving a scoped HTTP client builder and an asynchronous key reader. Its `search(query, signal)` returns ordered candidates with an opaque ID, language and format. Its `download(candidate, signal)` must validate the destination and return sanitized Arabic SRT. Use release metadata for local matching only. Pass cancellation signals through every request. The engine checks up to three candidates per provider, except for AnimeTosho where it can inspect up to twelve releases for attachments.

Search and downloads share one queue and cooldown per provider. OpenSubtitles spaces requests by 450 ms, retries transient failures once and respects Retry-After on 429 and 503 responses. The lookup budget including mapping is 16 seconds. Separate in-memory caches coalesce pending reads and respect no-store, no-cache, Age and max-age, with 60 seconds by default and a five-minute cap. Each cache holds at most 128 entries or 8 MiB by response size.

The backend-only `createKeyStore()` in `streaming/subtitle-keys.cjs` supports `set(id, value)`, `get(id)` and `remove(id)`. Windows DPAPI protects each key for the current user with provider-specific entropy under `%LOCALAPPDATA%\Dekoy\SubtitleKeys`. Other processes running as the same Windows user may also decrypt these files. Desktop profile settings use the local player service. There is no plaintext fallback or key readback endpoint. Never place keys in browser URLs, command arguments, cache keys, logs or source files.

Run `node --test tests/subtitle-engine.cjs tests/arabic-subtitles.cjs` for offline tests. On Windows, `node tests/desktop.cjs --external` exercises live subtitle lookup with temporary local media.

### Multi-segment AutoSync (Phase 20.8)

In **Automatic** mode, DEKOY keeps comparing recent Arabic cues with a reference track or detected speech after the first correction. A scene cut or inserted sequence can change the required delay abruptly. Each confirmed change is remembered for seeks during the current track session. Changing tracks or choosing **Analyze again** clears the map.

Allow several lines of dialogue after a new edit. The player needs at least six matching reference cues or eight speech intervals for a normal jump. A short post-credit pair can receive a low-confidence adjustment only near the end of an already matched file. Ambiguous timing, sparse dialogue and shifts beyond 60 seconds can prevent detection. Local subtitle files up to 4 MiB can supply an in-memory index of up to 20,000 timestamps. Embedded tracks and files without usable timestamps rely on observed cues.

Run `node tests/desktop.cjs --public-bleach-segments <original-srt-path>` with the original Arabic S17E41 file to check the 24m35s cut of God of Thunder and backward seeks. This opt-in test uses public P2P, exposes your IP and may upload pieces.

### Manual Arabic subtitle AutoSync (Phase 20.7)

During playback press **L**, choose **Add subtitle file** in the subtitle menu, or drop a local SRT, ASS, SSA or VTT file onto the player. The selected file stays active. When the player recognizes Arabic dialogue it starts AutoSync using the current mode, without changing the preferred language. The reference track takes priority. If none is available, speech detection needs audible playback. Automatic mode also tracks progressive drift.

Use **C > Subtitle settings > AutoSync** to see the timing source, status, confidence and current delay. Choose **Analyze again** to start fresh. Off and manual timing overrides are respected until you enable or resume AutoSync. Estimates are applied in MPV only. The original file is never rewritten.

Detection examines the filename and up to 64 KiB of local subtitle text, looking for Arabic dialogue cues in UTF-8 or BOM-marked UTF-16. Short samples, legacy encodings and languages sharing Arabic script can be ambiguous. A filename such as episode.ar.srt helps identify Arabic. Signs-only and forced tags can exclude a file from matching.

Run **node tests/desktop.cjs --import-formats** to test reference matching, reanalysis, switching and file integrity, and **--import-drift** for speech-only matching. **--public-import** opens a temporary Arabic copy with a known timing error through the native file picker during live playback. This optional test uses public P2P, exposes your IP and can upload pieces.

### AutoSync settings (Phase 20.5)

In the native player press **C** and choose **Subtitle settings > AutoSync**. Use the mouse or the arrow keys and Enter. Escape returns to the parent menu. The selected mode is saved in the existing local subtitle preferences.

- **Automatic** (default) checks for a fixed offset and keeps watching for drift and timing jumps.
- **Offset only** applies a single timing decision and stops monitoring that track.
- **Off** clears automatic correction while preserving any manual delay. It controls subtitle correction independently of the playback audio analysis worker.

**Analyze again** clears the previous decision and gathers fresh evidence. With correction disabled, **Enable and analyze** starts Automatic. Adjusting Sync manually or resetting appearance and sync takes precedence for the current session. **Resume AutoSync** clears the manual delay and starts a new analysis. Automatic matching supports embedded, downloaded and manually imported Arabic dialogue.

The panel shows the current MPV delay in seconds, timing source, status and confidence. **Aligned** means no change was needed. **Corrected** indicates a fixed offset and **Tracking drift** indicates a changing offset. Confidence describes the evidence supporting the timing estimate. Pending means evidence is still being collected. Low indicates uncertain timing or a short closing pair. Longer matches show Moderate or High. High requires at least nine matching pairs, at least 75% coverage of the smaller sample and consistent timing. These are qualitative indicators, not probability estimates.

Run **node tests/desktop.cjs --sync** to verify settings during local playback and across episodes. **--drift** exercises speech timing and **--public-drift** opens the panel during a public P2P test (see below). The native UI test also checks mouse and keyboard navigation.

### Progressive subtitle drift correction (Phase 20.4)

Desktop continues monitoring automatically selected Arabic subtitles after the initial offset decision. It estimates a linear timing change against the hidden reference track or, when unavailable, against detected speech. MPV receives small changes to the current subtitle delay as media time advances. Playback speed and subtitle files stay unchanged. The player state reports driftRate in seconds of correction per second of media and autoSyncSeconds for the current correction.

A rate requires at least 11 matched cues spanning 26 seconds with evidence throughout the interval. The estimator rejects ambiguous matches and rates above 5%. For smaller changes it retains up to 32 validated timing estimates spaced at least 30 seconds apart. A quiet or repetitive episode may never yield enough evidence. Timing differences below 0.32 seconds for reference subtitles or 0.60 seconds for speech are insufficient to establish drift.

Seeking discards unfinished samples and evaluates an established rate at the new position. Prediction is limited to the larger of 180 seconds or four measured window lengths beyond observed dialogue, so distant seeks may need more dialogue. A manual Sync change or reset stops further automatic timing changes for that session. Abrupt edits or missing scenes may still require manual adjustment.

After preparing the Phase 20.2 fixtures and rebuilding Desktop, run **node tests/desktop.cjs --drift** for a single Arabic track with a 3.5% clock error and a constant offset. The native UI test also covers slow drift, ambiguous matches, interruptions and outliers. The optional **node tests/desktop.cjs --public-drift** test stretches downloaded Arabic timestamps by 2.5% in the temporary test profile and checks the correction during playback and after seeking. Public P2P exposes your IP and may upload pieces.

### Audio-based Arabic subtitle synchronization (Phase 20.3)

When Desktop automatically selects Arabic dialogue and finds no eligible secondary subtitle track, it compares Arabic cue times with completed Silero speech intervals. It uses only timestamps from the current playback session. With an eligible reference track, the existing subtitle-to-subtitle method still takes priority.

The player keeps up to 40 recent entries per sequence and looks for a consistent offset across at least seven distinct onsets spanning 15 seconds or more. At least half the matched ends must agree within 0.8 seconds. Repetitive timing, silence or weak evidence can leave Sync unchanged. A confident median shift from 0.5 to 10 seconds is applied once through MPV. The Sync control shows **Auto** for an applied correction. Manual timing takes precedence. Seeking preserves a completed correction and clears unfinished analysis. Muted audio, songs, long gaps and differences between edits can prevent matching. Phase 20.4 continues sampling for gradual drift.

After preparing the Phase 20.2 test dependencies and rebuilding Desktop, run **node tests/desktop.cjs --audio-sync** for early, late and aligned Arabic-only files. Run **node tests/desktop.cjs --sync** for reference-track regression checks. The optional **node tests/desktop.cjs --public-audio-sync** test sets DEKOY_AUDIO_SYNC_ONLY=1 in a temporary profile to exclude reference tracks and shifts downloaded Arabic subtitles two seconds late. Public P2P exposes your IP and may upload pieces. The player state reports audioMatched, speechCues and autoSyncSeconds alongside the existing syncCues counts.

### Speech detection (Phase 20.2)

Desktop and standalone player builds stage [Silero VAD v6.3](https://github.com/snakers4/silero-vad/tree/v6.3) and [ONNX Runtime CPU 1.32.0](https://github.com/microsoft/onnxruntime/releases/tag/v1.32.0) with their notices under vad next to the executable. A background worker processes rendered audio locally in 32 ms windows. It requires five consecutive speech windows to confirm a start and eight quiet windows to confirm an end. The timestamps exclude the confirmation delay.

The player state vad object reports model readiness, window count, peak speech probability, current speaking flag and onset, completed segment count and latest start/end in media seconds. Missing times are -1. New playback generations discard previous detections and model context. Check mono.ready separately for capture availability. Missing runtime or model files leave playback available. Detection can miss brief or quiet lines and can mistake singing for speech. It does not transcribe audio or change subtitle timing.

Run native/DekoyPlayer/dependencies.ps1 -Tests, build Desktop and run **node tests/desktop.cjs --vad** with audio enabled. This plays a short excerpt of the upstream test recording surrounded by silence in MP4 and MKV, then checks seek resets. The optional **node tests/desktop.cjs --public-arabic** test with DEKOY_VAD_TEST=1 checks a live dialogue interval on public P2P, exposing the IP address to peers and potentially uploading pieces.

### Mono playback analysis (Phase 20.1)

During playback on Windows build 20348 and newer, DEKOY uses WASAPI process loopback for its own process tree. The worker uses the current MPV audio selection and playback clock. This captures rendered output, including any other audio from DEKOY child processes. It never falls back to microphone or system-wide capture. Mute, volume and speed can affect samples. Unsupported or failed activation leaves playback available.

The native Mono queue holds up to two seconds of signed 16-bit, 16 kHz mono PCM in memory. Each frame holds 320 samples with an estimated media time and generation. Pause, buffering, seeks, track changes and speed changes invalidate queued frames. The player bridge reports readiness, cumulative frame counts, non-silent counts and generation only. No samples are saved or sent to the browser.

After building Desktop and generating the existing Playback sample.mp4 fixture, run **node tests/desktop.cjs --mono** for local playback. Set DEKOY_EMBEDDED_TEST=1 and DEKOY_MONO_TEST=1 for **node --test tests/progressive.mjs** to exercise private Smart Stream playback. Repeat with DEKOY_DISABLE_MONO=1 for the baseline. Clear that variable before testing extraction. The optional public Arabic playback test also checks for a signal when DEKOY_MONO_TEST=1.

### Automatic Arabic subtitle synchronization (Phase 19.5)

For automatically selected Arabic dialogue (embedded or downloaded), Desktop compares cue start and end times against a hidden embedded dialogue track in another recognized language. English is preferred. Timing stays local. The player needs at least seven consistent pairs spanning ten seconds of dialogue. It waits for a clear match, so a quiet opening can delay correction. A seek clears incomplete samples.

One constant correction of 0.35 to 10 seconds in either direction can be applied per track. Subtitle settings show **Auto** next to the resulting Sync value. Manual Sync adjustments and reset take precedence for the session. Switching tracks clears an automatic offset. Seeking preserves an established correction. If neither method finds a reliable match, use manual Sync. Progressive drift is handled separately in Phase 20.4.

Run **node tests/desktop.cjs --sync** with the rebuilt Desktop for generated early, late and aligned tracks. **node tests/desktop.cjs --public-sync** is a separate opt-in Frieren test using a SubsPlease release and a temporary two-second delay in the downloaded Arabic SRT. It exposes your IP and may upload pieces. Use only with content you are authorized to share.

After building Desktop, close the running app and use `node tests/desktop.cjs --arabic` for temporary-profile MKV and MP4 playback checks. The native UI test checks the decoded Arabic cue and manual overrides. The private swarm tests in tests/progressive.mjs check subtitle track selection after seeking and desktop recovery.

In the native window, press **L** to add a local SRT, WebVTT, ASS or SSA subtitle, or drag a file onto the video. Press **C** and choose **Subtitle settings** for language, appearance and synchronization. Use **[** and **]** to shift subtitles earlier or later by 100 ms. Backspace resets the offset. See the [player guide](native/DekoyPlayer/README.md#subtitle-settings) for details.

### Anime playback

**Skip Intro** and **Skip Outro** appear during recognized segments in the player and episode browser. Press **I** in the player to skip the current segment. Detection is automatic and skipping is optional. An ending with a separate epilogue skips only to the end of the marked segment.

Named video chapters take priority. For seekable series episodes at least five minutes long, Dekoy also uses the AniZip AniList-to-MyAnimeList mapping and the [AniSkip API](https://api.aniskip.com/) for community timings. Requests contain public anime IDs and episode numbers. Media paths and signed playback URLs stay private. A duration difference over 12 seconds, missing data or network failure can leave some episodes without skip prompts. Different edits of similar length can still have different timings.

With autoplay enabled and a playable next episode, a five-second countdown follows the playback clock. Pause freezes it and seeking away hides it. Use **X**, the close icon on the countdown, or **Cancel** in the episode browser to stop this transition while retaining your autoplay preference.

### Resume and autoplay

Click a **Continue Watching** card on Home to open Details and automatically resume the saved episode or play Next Up. The Home banner and the Profile **Continue watching** and **Series progress** panels also open Details and start playback when you select **Resume**. Closing playback returns you to Details. For **Start over**, source selection, or provider settings, focus **Play** or **Resume** and press **Shift+F10**. If you originally chose a file manually, select the corresponding file again.

The browser saves seekable playback progress after the first second, then about every two seconds and on pause, stop or page exit. MPV supplies the clock. History is grouped by AniList ID and episode number under dekoy:progress: in browser storage. Tabs in the same browser profile and origin share it. No file paths, media URLs or source tokens are saved in history. There is no account or cloud sync.

**Autoplay next** defaults to on for series. The checkbox saves your preference. Only a natural end marks an episode watched, queues the next listed episode or removes the finished title. Stop and manual skips retain your place. Autoplay resolves the next source again, preferring a matching source label and otherwise the first configured source. If none is available, playback stops and the episode browser offers manual selection. Each transition opens a new native session and restores fullscreen, mute and volume.

- Place local media under %USERPROFILE%\Videos\Dekoy\<AniList ID>\<episode number>.mp4 or .mkv, using the numeric ID and unpadded number. Example: `%USERPROFILE%\Videos\Dekoy\154587\1.mkv`. Override the library root with DEKOY_LIBRARY before starting the server.
- Use the displayed episode number, including episode 0 and absolute One Piece arc numbers. Movies use 1. Each separately listed season uses its own AniList ID.
- **Choose local file** opens the Windows picker for one playback session without changing the library.
- For multiple qualities, custom paths or authorized streams, create `%LOCALAPPDATA%\Dekoy\sources.json` outside the project, or set DEKOY_SOURCES to its absolute path. Use an object keyed by AniList ID and episode number. The following entries illustrate the format. Replace the paths and URLs with your own.

~~~json
{
  "154587:1": [
    {"label":"Local 1080p","file":"D:/Anime/Frieren/01.mkv"},
    {"label":"HLS · Auto","url":"https://media.example.org/episode-1/master.m3u8"},
    {"label":"DASH","url":"https://media.example.org/episode-1/manifest.mpd"},
    {"label":"Direct 720p","url":"https://media.example.org/episode-1.mp4","expiresAt":"2030-01-01T00:00:00Z"}
  ]
}
~~~

Each entry has one absolute local file or direct media URL. Use trusted, authorized HTTPS endpoints and manifests, including trusted redirects and segment hosts. HTTP is accepted only for loopback sources. Signed URLs are supported. Keep credentials out of labels, source control and logs. The configuration is a local plaintext file. Protect it as you would any file containing access tokens. No credentials or media are bundled. AniList provides metadata. Subscription watch pages, DRM playback, automatic token renewal and account sign-in are outside this integration.

The server checks available files and optional ISO expiry times on lookup and again at launch. Replace expired URLs in the file and choose **Retry**, or reselect the episode. The browser receives source labels and temporary IDs. The native player receives the location over its private pipe.

## Data flow and configuration

Classic scripts are loaded in dependency order in `index.html` to support file URLs.

- `anilist/client.js` posts public queries to https://graphql.anilist.co with credentials omitted and a 10-second timeout. It serializes calls per page, spaces starts by at least 500 ms and caps them at 28 per rolling minute. HTTP 429 or zero remaining budget pauses requests until Retry-After or X-RateLimit-Reset, with a conservative 61-second default. Retry is manual. See [rate limits](https://docs.anilist.co/guide/rate-limiting).
- `anilist/queries.js` defines the batched home operation, paginated search and title details. Home shows ten results per collection, including popular airing TV series and released movies. Bundled rows are used only when discovery fails. Detail previews include up to eight characters and eight recommendations. Spoiler and adult tags are excluded. The current season uses the browser’s calendar quarter.
- `anilist/cache.js` coalesces concurrent requests, stores up to 40 entries in memory and 24 in session storage. Browse and home expire after ten minutes, details after one hour. On network or service failure previously fetched results can be shown for up to 24 hours. `anilist/errors.js` interprets cooldown headers and formats errors.
- `anilist/model.js` defines filters, date defaults and stable local keys. `anilist/mapper.js` normalizes titles, dates, relationships, artwork and HTTPS links. `anilist/service.js` exposes home, search and details, and keeps minimal saved card snapshots. The original ten keys in wanoList and wanoRecent remain unchanged. Other keys are 10 plus AniList ID. Keep the seed order fixed.
- `discovery.js` and `discovery.css` handle sections, filters, detail content, 420 ms search debounce, stale response protection, retry and fallback. `catalog.js` contains the ten existing titles and curated feature order. The home hero uses up to five trending airing or finished anime with banners and descriptions from the same AniList home request. Returning home uses the ten-minute discovery cache. The curated lineup is the offline fallback. Its Wano arc keeps its own synopsis and episode link because AniList ID 21 represents the entire series. Bundled AniList backdrops keep the featured titles visible offline.
- `logos.js` prefers bundled title artwork by AniList ID. Other titles reuse the AniZip mapping for MetaHub logos or TVDB Clearlogo images. Allow images from images.metahub.space and artworks.thetvdb.com. Provider artwork is not individually verified. Missing logos retain accessible text. Run `node tests/logos.cjs` for live logo and fallback checks. See [logo sources](logos/sources.md), [banner credits](art/sources.md) and [font license](OFL.txt).
- `playback.js` keeps the Netflix handoff for Spirited Away. Other titles link directly to their AniList pages for information. Opening a metadata page does not record playback. Existing history remains available.

## Checks

Node 22+ is recommended. Run `node tests/client.cjs` for isolated error, rate limit and cache tests and `node tests/live.cjs` for three real public queries. For Edge UI tests install Playwright Core locally with `npm install --no-save --package-lock=false playwright-core`. Run `node tests/browser.cjs` for live discovery, search, pagination, saved cards and offline recovery, then `node tests/providers.cjs` for offline provider handoffs. Edge must be installed. Provider navigation is intercepted before leaving the browser.

## Episode browser

The yellow Filler and blue Mixed labels use the 2026-12-27 snapshot from [FillerLists and its sources](https://fillerlists.com/data). The adapted classification data in `episode-source.js` is distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). It retains only filler and mixed records, converts broadcast numbers to AniList-local episode numbers and compresses consecutive numbers into inclusive ranges. Recheck season offsets against AniList when refreshing the data. Canon, unknown and ambiguous entries stay unmarked. Run `node tests/episode-labels.cjs` for offline browser coverage.

Watch Now opens the episode selector from the hero or any anime details screen. The external button opens AniList unless an independent playback provider is configured. The offline Wano hero opens its curated arc. The One Piece catalog entry opens the whole series when online. Missing episode images and synopses are marked unavailable rather than copied from the series. Upcoming titles and series without a known episode list show availability information. Use the arrow keys, Home and End to select episodes without playing. Click a card or press Enter or Space to start playback. Escape returns to the carousel.

Episode names, air dates, ratings, runtimes, still URLs and synopses in `episodes-data.js` are adapted from [TVmaze](https://www.tvmaze.com/api#licensing) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The data subset is redistributed under that license. Source show IDs are [One Piece](https://www.tvmaze.com/shows/1505), [Frieren](https://www.tvmaze.com/shows/69956), [Demon Slayer](https://www.tvmaze.com/shows/41469) and [Solo Leveling](https://www.tvmaze.com/shows/64632). Stills load from static.tvmaze.com and remain the property of their respective owners.

For series with more than 50 episodes, use the sticky range menu or press **/** and enter an episode number. **Current** returns to the playing or saved episode. Jumping scrolls without starting playback.

### Episode data sources

The browser loads [AniZip](https://api.ani.zip/) mappings by AniList media ID only when a viewer requests a series without complete local coverage. `episode-source.js` merges numeric season-local keys with AniList streaming episodes. It ignores non-episode extras, uses the next airing number to exclude upcoming episodes when available, and checks for conflicting broadcast order. It consults [TVmaze](https://www.tvmaze.com/api) via the mapped TVDB ID for missing fields, using a unique normalized title or unambiguous air date. English episode titles from AniList, AniZip and matching TVmaze records take priority over romanized or Japanese titles. Provider metadata can be incomplete or differ between releases. Movies use the original film metadata.

Lookups use a six-hour browser session cache, deduplicate simultaneous requests and honor HTTP 429 cooldowns. Permit connections to api.ani.zip, api.tvmaze.com, and the HTTPS image hosts referenced by these services. TVmaze data is licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Additional local stills and sources are listed in [artwork credits](art/sources.md).

Run `node tests/episodes.cjs` with Playwright Core and Edge to measure live episode coverage across a sample of series. The check counts metadata fields, not the availability of every individual image file.
