<div align="center">

# Twitchphobe

<img src="https://count.getloli.com/@marek-codex.twitchphobe?theme=booru-lewd" alt="README image loads — anime counter" width="480" />

<br />

[![Latest Release](https://img.shields.io/github/v/release/Marek-Codex/Twitchphobe?style=flat-square&color=3CA0FF&label=Release)](https://github.com/Marek-Codex/Twitchphobe/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Marek-Codex/Twitchphobe/total?style=flat-square&color=A03CFF&label=Downloads)](https://github.com/Marek-Codex/Twitchphobe/releases)
[![Stars](https://img.shields.io/github/stars/Marek-Codex/Twitchphobe?style=flat-square&color=F0B35A&label=Stars)](https://github.com/Marek-Codex/Twitchphobe/stargazers)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-3CA0FF?style=flat-square)
![Zero Remote Scripts](https://img.shields.io/badge/Engine-Zero%20Remote%20Scripts-4ED6A7?style=flat-square)
![JavaScript](https://img.shields.io/badge/Vanilla%20JS-No%20Dependencies-A03CFF?style=flat-square&logo=javascript&logoColor=white)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-4ED6A7?style=flat-square)](LICENSE)
[![Twitch](https://img.shields.io/badge/Twitch-marekcodex-A03CFF?style=flat-square&logo=twitch&logoColor=white)](https://twitch.tv/marekcodex)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-Support%20Plexus%20Forge-3CA0FF?style=flat-square&logo=kofi&logoColor=white)](https://ko-fi.com/marekcodex)

</div>

Watch subscriber-only Twitch VODs without subscribing — lightweight MV3, zero remote scripts, zero dependencies, by **Plexus Forge** (**MarekCodex**).

> Just two plain JS files running locally in your browser. No vendored player, no backend, no remote script imports — when Twitch's VOD playlist bouncer says no, Twitchphobe builds the master playlist directly from the public HLS renditions and hands it right back to the player.

---

## What It Does

- **Synthesizes sub-only VOD playlists** — When `usher.ttvnw.net` rejects a subscriber-only VOD (v1 or v2), Twitchphobe queries public video metadata, probes which qualities exist (`chunked` up to `1440p60` down to `160p30`, including `720p30`), detects **H.264 (TS/MP4)** and **HEVC (`hev1`/`hvc1`)** codecs, and returns a playable master `.m3u8`.
- **Handles muted-segment rewrites** — Rewrites `-unmuted` to `-muted` on CloudFront VOD playlists when needed while leaving clean playlists and public VODs completely untouched.
- **Handles archives, highlights & uploads** — Supports both modern VOD paths and legacy pre-2023 uploaded VOD paths.
- **Zero `importScripts`, zero CSP crashes** — Runs directly in MV3 `MAIN` world and inlines the worker hook straight into Twitch's player worker blob, so it works smoothly on Chromium/Brave, Firefox 128+, and userscript managers.
- **Polite network layer** — Built-in concurrency cap (`4`), exponential backoff with `Retry-After`, timeout guards, and a 5-minute in-memory cache using the worker's native `fetch` (zero recursion).
- **Removes cosmetic sub-only badges** — Strips `.video-preview-card-restriction` / `sub-only-vod` preview overlays with an rAF-coalesced `MutationObserver`.

---

## Installation

### Option A: Userscript (One-Click)

Works with **Tampermonkey**, **Violentmonkey**, or **ScriptCat** *(set ScriptCat injection mode to **Page**)*. Includes `@updateURL` / `@downloadURL` so updates roll out automatically.

[![Install Twitchphobe.user.js](https://img.shields.io/badge/One--Click%20Install-Twitchphobe.user.js-A03CFF?style=for-the-badge&logo=javascript&logoColor=white)](https://raw.githubusercontent.com/Marek-Codex/Twitchphobe/main/userscript/Twitchphobe.user.js)

### Option B: Browser Extension (From Releases)

Grab the latest build from [Releases](https://github.com/Marek-Codex/Twitchphobe/releases):

| Browser | File | How to Load |
| :--- | :--- | :--- |
| **Chromium** *(Brave, Chrome, Edge, Opera, Vivaldi)* | `Twitchphobe-2.0.0-dragdrop.zip` | Enable **Developer mode** on `chrome://extensions` and drag the zip in |
| **Chromium** *(unpacked)* | `Twitchphobe-2.0.0-unpacked.zip` | Unzip, enable **Developer mode**, click **Load unpacked** → pick `Twitchphobe/` |
| **Firefox** *(128+)* | `Twitchphobe-2.0.0.xpi` | `about:debugging` → **This Firefox** → **Load Temporary Add-on** *(temporary unless signed)* |

---

## How It Works

```text
vod.js + page.js (MAIN world — shared by extension & userscript)
  ├─ wraps window.Worker and inlines vod.js straight into the player worker blob
  │    (zero importScripts, zero web_accessible_resources, zero CSP errors)
  └─ strips cosmetic sub-only badges via an rAF-coalesced MutationObserver

vod.js (inside Twitch's player worker)
  ├─ captures nativeFetch first so internal probes never recurse
  ├─ CloudFront .m3u8: swaps "-unmuted" -> "-muted" only when needed
  └─ Usher VOD rejection (v1 / v2): fetches public metadata, probes qualities +
       codecs (H.264 & HEVC), and serves a synthesized master playlist
```

Check DevTools (`F12`) → **Console** and filter for `Twitchphobe` if a VOD won't load — you'll see `[Twitchphobe] v2.0.0 ready`, `[Twitchphobe] player worker hooked`, and `[Twitchphobe] synthesized playlist for VOD ...`.

---

## Optional: Use Your Own Client-ID

In `src/vod.js` → `CONFIG.clientId`, you can swap in your own app ID from [dev.twitch.tv](https://dev.twitch.tv) to use a separate rate-limit bucket. No OAuth required; the default works out of the box.

---

## Workspace Layout & Development

```text
.github/workflows/ci.yml        # Runs unit tests & userscript sync check on push/PR
manifest.json                   # MV3 MAIN-world manifest (zero unused permissions)
src/
  vod.js                        # Worker-world fetch layer + HLS playlist synthesizer
  page.js                       # MAIN-world Worker injector + sub-only badge cleanup
userscript/
  Twitchphobe.user.js           # Generated single-file userscript (built from src/)
scripts/
  build.js                      # Generates userscript/Twitchphobe.user.js (--check to verify)
  test.js                       # Node vm test suite (no browser, no network)
  package.ps1                   # Builds, tests, and packages zips/.xpi + SHA256SUMS.txt into dist/
icons/
  icon128.png                   # Extension icon
```

```powershell
node scripts/build.js                                          # regenerate userscript/Twitchphobe.user.js
node scripts/test.js                                           # run all unit tests + sync check
node scripts/build.js --check                                  # verify userscript matches src/
powershell -ExecutionPolicy Bypass -File scripts/package.ps1   # build + test + package into dist/
```

---

## Credits

The playlist-synthesis approach builds on [besuper/TwitchNoSub](https://github.com/besuper/TwitchNoSub) (Apache-2.0). Twitchphobe is an independent, leaner reimplementation with zero vendored player files, zero dependencies, and zero remote script loading.

---

## Stats & Star History

<div align="center">
<a href="https://star-history.com/#Marek-Codex/Twitchphobe&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Marek-Codex/Twitchphobe&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=Marek-Codex/Twitchphobe&type=Date" />
    <img alt="Twitchphobe Star History Chart" src="https://api.star-history.com/svg?repos=Marek-Codex/Twitchphobe&type=Date" width="600" />
  </picture>
</a>

<br />

![Last Commit](https://img.shields.io/github/last-commit/Marek-Codex/Twitchphobe?style=flat-square&color=3CA0FF&label=Last%20Commit)
![Repo Size](https://img.shields.io/github/repo-size/Marek-Codex/Twitchphobe?style=flat-square&color=A03CFF&label=Repo%20Size)
![Commit Activity](https://img.shields.io/github/commit-activity/m/Marek-Codex/Twitchphobe?style=flat-square&color=4ED6A7&label=Commits%2Fmo)

</div>

> The README badges and anime counter are external images served by Shields.io and Moe Counter; the counter tracks image loads, not unique installs.

---

## Community & Support

Built by **MarekCodex** under **Plexus Forge** for the **Codex Plexus** community (*Guardians of Codex*).

- **Twitch:** [twitch.tv/marekcodex](https://twitch.tv/marekcodex)
- **Hub:** [marekcodex.tv](https://marekcodex.tv)
- **Ko-fi:** [ko-fi.com/marekcodex](https://ko-fi.com/marekcodex)

Licensed under the [Apache License 2.0](LICENSE) — keep the [NOTICE](NOTICE) attached if you redistribute or fork.
