# Changelog

## v2.0.0 — 2026-12-21

Initial public release.

### Highlights
- Native MV3 `"world": "MAIN"` injection (Firefox `128+` with `data_collection_permissions: { required: ["none"] }`) — zero `importScripts()` CSP errors, zero `web_accessible_resources`, and zero unused `host_permissions`.
- Consolidated worker module ([src/vod.js](src/vod.js)) shared verbatim by both the extension and the self-contained userscript ([userscript/Twitchphobe.user.js](userscript/Twitchphobe.user.js) with `@updateURL` / `@downloadURL`).
- Captures `nativeFetch` before wrapping `self.fetch` so rendition and codec probes never recurse into the CloudFront rewrite hook.
- Supports archives, highlights, and both modern and pre-`2023-02-03` legacy uploaded VOD paths, `api/v2/vod/` URLs, `720p30`, and H.264/HEVC (`hev1`/`hvc1`) detection with non-`Range` fallback.
- Preserves `response.url`, `redirected`, and `type` on synthesized responses while leaving public VODs, clean CloudFront playlists, and non-200 responses untouched.
- Ships with a 20-check Node `vm` test suite (`scripts/test.js`), GitHub Actions CI, reproducible release packaging with `SHA256SUMS.txt` (`scripts/package.ps1`), and Apache-2.0 licensing.
