# Dekoy

Open `index.html` directly in a current browser or serve this directory as a static site. No build, account, API key, OAuth token or client secret is needed. Public metadata comes from the [AniList GraphQL API](https://docs.anilist.co/). Allow HTTPS connections to graphql.anilist.co and images from AniList CDNs.

Search with `/`, move between cards or featured titles with the arrow keys, and close dialogs with Escape. Series and Movies support genre filters. Search also supports format, release season, year, status and sort order. Use Load more to fetch another 20 results.

## Data flow and configuration

Classic scripts are loaded in dependency order in `index.html` to support file URLs.

- `anilist/client.js` posts public queries to https://graphql.anilist.co with credentials omitted and a 10-second timeout. It serializes calls per page, spaces starts by at least 500 ms and caps them at 28 per rolling minute. HTTP 429 or zero remaining budget pauses requests until Retry-After or X-RateLimit-Reset, with a conservative 61-second default. Retry is manual. See [rate limits](https://docs.anilist.co/guide/rate-limiting).
- `anilist/queries.js` defines the batched home operation, paginated search and title details. Home shows the first ten results per collection. Detail previews include up to eight characters and eight recommendations. Spoiler and adult tags are excluded. The current season uses the browser’s calendar quarter.
- `anilist/cache.js` coalesces concurrent requests, stores up to 40 entries in memory and 24 in session storage. Browse and home expire after ten minutes, details after one hour. On network or service failure previously fetched results can be shown for up to 24 hours. `anilist/errors.js` interprets cooldown headers and formats errors.
- `anilist/model.js` defines filters, date defaults and stable local keys. `anilist/mapper.js` normalizes titles, dates, relationships, artwork and HTTPS links. `anilist/service.js` exposes home, search and details, and keeps minimal saved card snapshots. The original ten keys in wanoList and wanoRecent remain unchanged. Other keys are 10 plus AniList ID. Keep the seed order fixed.
- `discovery.js` and `discovery.css` handle sections, filters, detail content, 420 ms search debounce, stale response protection, retry and fallback. `catalog.js` contains the ten existing titles and curated feature order. The Wano arc keeps its own synopsis and episode link because AniList ID 21 represents the entire series. Bundled AniList backdrops keep the featured titles visible offline.
- `logos.js` maps AniList IDs to transparent PNG or WebP files in `logos/`. Missing artwork falls back to typography. See [logo sources](logos/sources.md), [banner credits](art/sources.md) and [font license](OFL.txt).
- `playback.js` maps the existing titles to Crunchyroll or Netflix independently of metadata. Continue Watching remembers provider launches, while the provider controls progress and availability. Other titles open AniList and list the external links returned by AniList. No provider credentials are stored.

## Checks

Node 22+ is recommended. Run `node tests/client.cjs` for isolated error, rate limit and cache tests and `node tests/live.cjs` for three real public queries. For Edge UI tests install Playwright Core locally with `npm install --no-save --package-lock=false playwright-core`. Run `node tests/browser.cjs` for live discovery, search, pagination, saved cards and offline recovery, then `node tests/providers.cjs` for offline provider handoffs. Edge must be installed. Provider navigation is intercepted before leaving the browser.
