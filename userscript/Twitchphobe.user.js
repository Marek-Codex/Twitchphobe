// ==UserScript==
// @name         Twitchphobe
// @namespace    https://github.com/Marek-Codex/Twitchphobe
// @version      2.0.0
// @description  Watch subscriber-only Twitch VODs without subscribing. Lightweight MV3, zero remote scripts, runs entirely client-side.
// @author       Marek-Codex
// @match        *://*.twitch.tv/*
// @icon         https://raw.githubusercontent.com/Marek-Codex/Twitchphobe/main/icons/icon128.png
// @updateURL    https://raw.githubusercontent.com/Marek-Codex/Twitchphobe/main/userscript/Twitchphobe.user.js
// @downloadURL  https://raw.githubusercontent.com/Marek-Codex/Twitchphobe/main/userscript/Twitchphobe.user.js
// @grant        none
// @inject-into  page
// @run-at       document-start
// @all-frames   true
// @license      Apache-2.0
// ==/UserScript==

// GENERATED FILE — do not edit by hand. Edit src/vod.js or src/page.js
// and run: node scripts/build.js
/* ============================================================================
 * Twitchphobe :: vod.js — runs inside Twitch's player worker.
 *
 * In MAIN world (extension or userscript), exports window.__twitchphobeWorker
 * so page.js can serialize and inline it directly into Twitch's player worker
 * blob — no importScripts(), no web_accessible_resources, no CSP errors.
 *
 * Consolidates the throttled/retried/cached fetch layer and HLS playlist
 * synthesis in one tiny file. Captures nativeFetch FIRST so quality probes
 * never recurse back into the CloudFront rewrite hook.
 * ==========================================================================*/
function twitchphobeWorker() {
  'use strict';

  if (self.__twitchphobePatched) return;
  self.__twitchphobePatched = true;

  const LOG = '[Twitchphobe]';
  const M3U8_TYPE = 'application/vnd.apple.mpegurl';

  try {
    /* --- Config: swap clientId for your own dev.twitch.tv app if desired --- */
    const CONFIG = {
      clientId: 'kimne78kx3ncx6brgo4mv6wki5h1ko',
      gqlUrl: 'https://gql.twitch.tv/gql',
      maxConcurrent: 4,
      retries: 2,
      cacheTtl: 5 * 60 * 1000,
      fetchTimeoutMs: 8000
    };

    // Only uploads created before 2023-02-03 use the legacy /{login}/{vodId}/{specialId}/ path.
    // Checking Date.now() - createdAt > 7 broke every post-2023 upload older than a week.
    const OLD_UPLOAD_CUTOFF = Date.UTC(2023, 1, 3);

    const QUALITIES = [
      { key: 'chunked', resolution: 'chunked', frameRate: 60 },
      { key: '1440p60', resolution: '2560x1440', frameRate: 60 },
      { key: '1080p60', resolution: '1920x1080', frameRate: 60 },
      { key: '720p60', resolution: '1280x720', frameRate: 60 },
      { key: '720p30', resolution: '1280x720', frameRate: 30 },
      { key: '480p30', resolution: '854x480', frameRate: 30 },
      { key: '360p30', resolution: '640x360', frameRate: 30 },
      { key: '160p30', resolution: '284x160', frameRate: 30 }
    ];

    // Standard descending bitrate ladder so source ("chunked") always ranks first.
    const BANDWIDTH = {
      chunked: 12000000,
      '1440p60': 9000000,
      '1080p60': 6500000,
      '720p60': 4500000,
      '720p30': 3000000,
      '480p30': 1800000,
      '360p30': 900000,
      '160p30': 350000
    };

    // Capture the real fetch BEFORE we wrap self.fetch below — otherwise our own
    // rendition and codec probes would loop straight back into the CloudFront hook.
    const nativeFetch = self.fetch.bind(self);

    const cache = new Map();
    const queue = [];
    let active = 0;

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    const acquire = () =>
      new Promise((resolve) => {
        if (active < CONFIG.maxConcurrent) {
          active++;
          resolve();
        } else {
          queue.push(resolve);
        }
      });

    const release = () => {
      active--;
      const next = queue.shift();
      if (next) {
        active++;
        next();
      }
    };

    const limited = async (fn) => {
      await acquire();
      try {
        return await fn();
      } finally {
        release();
      }
    };

    const fetchWithTimeout = async (url, init) => {
      if (typeof AbortController !== 'function' || typeof setTimeout !== 'function') {
        return nativeFetch(url, init);
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), CONFIG.fetchTimeoutMs);
      try {
        const opts = Object.assign({}, init || {}, { signal: controller.signal });
        return await nativeFetch(url, opts);
      } finally {
        if (typeof clearTimeout === 'function') clearTimeout(timer);
      }
    };

    const withRetry = async (url, init) => {
      let lastErr = null;
      for (let attempt = 0; attempt <= CONFIG.retries; attempt++) {
        try {
          const res = await limited(() => fetchWithTimeout(url, init));
          if (res.status !== 429 && res.status < 500) return res;
          lastErr = null;
          const retryAfter = res.headers && typeof res.headers.get === 'function'
            ? parseFloat(res.headers.get('Retry-After'))
            : NaN;
          const backoff = Number.isFinite(retryAfter) ? retryAfter * 1000 : 250 * 2 ** attempt;
          await sleep(Math.min(backoff, 5000));
        } catch (err) {
          lastErr = err;
          await sleep(Math.min(250 * 2 ** attempt, 5000));
        }
      }
      if (lastErr) throw lastErr;
      return null;
    };

    const cached = (key) => {
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < CONFIG.cacheTtl) return hit.value;
      return undefined;
    };

    const store = (key, value) => {
      cache.set(key, { at: Date.now(), value });
      return value;
    };

    const getText = async (url, opts = {}) => {
      const key = `text:${url}:${opts.range || 0}`;
      const hit = cached(key);
      if (hit !== undefined) return hit;

      try {
        const init = { cache: 'force-cache' };
        if (opts.range) init.headers = { Range: `bytes=0-${opts.range - 1}` };

        const res = await withRetry(url, init);
        if (!res || !res.ok) return null;

        return store(key, await res.text());
      } catch {
        return null;
      }
    };

    const gql = async (query, variables) => {
      const key = `gql:${query}:${variables ? JSON.stringify(variables) : ''}`;
      const hit = cached(key);
      if (hit !== undefined) return hit;

      try {
        const res = await withRetry(CONFIG.gqlUrl, {
          method: 'POST',
          headers: {
            'Client-Id': CONFIG.clientId,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(variables ? { query, variables } : { query })
        });
        if (!res || !res.ok) return null;

        return store(key, await res.json());
      } catch {
        return null;
      }
    };

    const createServingId = () => {
      const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
      const bytes = new Uint8Array(32);
      if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        crypto.getRandomValues(bytes);
      } else {
        for (let i = 0; i < 32; i++) bytes[i] = Math.floor(Math.random() * 256);
      }
      let id = '';
      for (let i = 0; i < 32; i++) id += alphabet[bytes[i] % alphabet.length];
      return id;
    };

    const makeResponse = (body, init, meta) => {
      const res = new Response(body, init);
      if (meta) {
        try {
          Object.defineProperty(res, 'url', { value: meta.url || '', configurable: true });
          Object.defineProperty(res, 'redirected', { value: !!meta.redirected, configurable: true });
          Object.defineProperty(res, 'type', { value: meta.type || 'cors', configurable: true });
        } catch {
          // Ignore if Response properties are non-configurable
        }
      }
      return res;
    };

    const getUrlString = (input) => {
      if (typeof input === 'string') return input;
      if (typeof URL !== 'undefined' && input instanceof URL) return input.href;
      if (typeof Request !== 'undefined' && input instanceof Request) return input.url;
      return String(input || '');
    };

    const fetchVideoMeta = async (vodId) => {
      const json = await gql(
        'query($id: ID!){ video(id: $id){ broadcastType, createdAt, seekPreviewsURL, owner { login } } }',
        { id: vodId }
      );
      return (json && json.data && json.data.video) || null;
    };

    const probeQuality = async (url) => {
      const body = await getText(url);
      if (!body) return null;
      if (body.includes('.ts')) return 'avc1.4D001E';

      if (body.includes('.mp4')) {
        const initUrl = url.replace(/[^/]+\.m3u8$/, 'init-0.mp4');
        let init = await getText(initUrl, { range: 4096 });
        if (!init) init = await getText(initUrl);
        if (!init) return 'hev1.1.6.L93.B0';
        return init.includes('hev1') || init.includes('hvc1')
          ? 'hev1.1.6.L93.B0'
          : 'avc1.4D001E';
      }

      return null;
    };

    const buildPlaylist = async (vodId, meta, isV2) => {
      if (!meta || !meta.seekPreviewsURL) return null;

      const seekUrl = new URL(meta.seekPreviewsURL);
      const domain = seekUrl.host;
      const parts = seekUrl.pathname.split('/');
      const marker = parts.findIndex((p) => p.includes('storyboards'));
      const specialId = marker > 0 ? parts[marker - 1] : null;
      if (!specialId) return null;

      const broadcastType = (meta.broadcastType || '').toLowerCase();
      const login = (meta.owner && meta.owner.login) || '';
      const createdMs = Date.parse(meta.createdAt || '');
      const isOldUpload =
        broadcastType === 'upload' &&
        Number.isFinite(createdMs) &&
        createdMs > 0 &&
        createdMs < OLD_UPLOAD_CUTOFF;

      const urlFor = (key) => {
        if (broadcastType === 'highlight') {
          return `https://${domain}/${specialId}/${key}/highlight-${vodId}.m3u8`;
        }
        if (isOldUpload && login) {
          return `https://${domain}/${login}/${vodId}/${specialId}/${key}/index-dvr.m3u8`;
        }
        return `https://${domain}/${specialId}/${key}/index-dvr.m3u8`;
      };

      const probed = await Promise.all(
        QUALITIES.map(async (q) => {
          const url = urlFor(q.key);
          return { ...q, url, codec: await probeQuality(url) };
        })
      );

      // Hardware-seeded serving ID via crypto.getRandomValues (uniform, no Math.random pattern).
      const out = [
        '#EXTM3U',
        `#EXT-X-TWITCH-INFO:ORIGIN="s3",B="false",REGION="NA",USER-IP="127.0.0.1",SERVING-ID="${createServingId()}",CLUSTER="cloudfront_vod",USER-COUNTRY="US",MANIFEST-CLUSTER="cloudfront_vod"`
      ];

      let matched = 0;
      for (let i = 0; i < probed.length; i++) {
        const { key, resolution, frameRate, url, codec } = probed[i];
        if (!codec) continue;
        matched++;
        const bandwidth = BANDWIDTH[key];

        if (isV2) {
          const source = key === 'chunked' ? 'source' : 'transcode';
          out.push(
            `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},CODECS="${codec},mp4a.40.2",RESOLUTION=${resolution},FRAME-RATE=${frameRate},STABLE-VARIANT-ID="${key}",IVS-NAME="${key}",IVS-VARIANT-SOURCE="${source}"`,
            url
          );
        } else {
          const enabled = key === 'chunked' ? 'YES' : 'NO';
          out.push(
            `#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="${key}",NAME="${key}",AUTOSELECT=${enabled},DEFAULT=${enabled}`,
            `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},CODECS="${codec},mp4a.40.2",RESOLUTION=${resolution},VIDEO="${key}",FRAME-RATE=${frameRate}`,
            url
          );
        }
      }

      return matched > 0 ? { text: out.join('\n'), count: matched } : null;
    };

    const USHER_VOD_RE = /^https:\/\/usher\.ttvnw\.net\/(?:api\/v2\/)?vod\//;

    self.fetch = async (input, init) => {
      const url = getUrlString(input);
      const response = await nativeFetch(input, init);
      if (!response) return response;

      // Branch 1: CloudFront VOD playlists — swap "-unmuted" to "-muted" only when needed.
      if (response.status === 200 && url.includes('cloudfront') && url.includes('.m3u8')) {
        try {
          const body = await response.clone().text();
          if (!body.includes('-unmuted')) return response;
          return makeResponse(
            body.replace(/-unmuted/g, '-muted'),
            { status: 200, headers: { 'Content-Type': M3U8_TYPE } },
            { url: response.url || url, redirected: response.redirected, type: response.type }
          );
        } catch {
          return response;
        }
      }

      // Branch 2: Usher rejected a sub-only VOD — synthesize the master playlist.
      if (USHER_VOD_RE.test(url) && response.status !== 200) {
        const vodId = url.split('?')[0].split('.m3u8')[0].split('/').pop();
        const isV2 = url.includes('/vod/v2') || url.includes('/api/v2/vod/');

        try {
          const meta = await fetchVideoMeta(vodId);
          const built = meta ? await buildPlaylist(vodId, meta, isV2) : null;
          if (!built) {
            console.warn(`${LOG} no reachable renditions for VOD ${vodId}`);
            return response;
          }
          console.info(`${LOG} synthesized playlist for VOD ${vodId} (${built.count} qualities)`);
          return makeResponse(
            built.text,
            { status: 200, headers: { 'Content-Type': M3U8_TYPE } },
            { url: response.url || url, redirected: false, type: 'cors' }
          );
        } catch (err) {
          console.warn(`${LOG} playlist synth failed for VOD ${vodId}:`, err);
          return response;
        }
      }

      return response;
    };

    console.info(`${LOG} player worker hooked`);
  } catch (err) {
    console.error(`${LOG} worker hook error:`, err);
  }
}

if (typeof window !== 'undefined') {
  window.__twitchphobeWorker = twitchphobeWorker;
} else if (typeof self !== 'undefined') {
  twitchphobeWorker();
}

/* ============================================================================
 * Twitchphobe :: page.js — MAIN-world hook (shared by extension & userscript)
 *
 *   1. Inlines window.__twitchphobeWorker straight into Twitch's player worker
 *      blob (zero importScripts, zero web_accessible_resources, zero CSP errors).
 *   2. Removes cosmetic "subscribers only" preview badges with an rAF-coalesced
 *      MutationObserver.
 * ==========================================================================*/
(() => {
  'use strict';

  if (window.__twitchphobeLoaded) return;
  window.__twitchphobeLoaded = true;

  const workerFn = window.__twitchphobeWorker;
  if (typeof workerFn !== 'function') return;
  try {
    delete window.__twitchphobeWorker;
  } catch {
    // Ignore non-configurable property
  }

  const LOG = '[Twitchphobe]';

  try {
    const loc = typeof location !== 'undefined' ? location : window.location;
    const isTop = typeof window.top === 'undefined' || window === window.top;
    if (isTop || (loc && loc.hostname === 'player.twitch.tv')) {
      console.info(`${LOG} v2.0.0 ready`);
    }
  } catch {
    // Cross-origin iframe
  }

  const isTwitchBlob = (urlStr) => {
    try {
      const origin = new URL(urlStr).origin;
      if (!origin || origin === 'null') return true;
      return origin.endsWith('.twitch.tv');
    } catch {
      return true;
    }
  };

  const NativeWorker = window.Worker;

  // Sync XHR is unavoidable inside a Worker constructor (no `await` allowed here) —
  // we need Twitch's blob: worker source in hand before constructing the patched Worker.
  const readSync = (urlStr) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', urlStr, false);
    xhr.overrideMimeType('text/javascript');
    xhr.send();
    return xhr.responseText;
  };

  window.Worker = class Worker extends NativeWorker {
    constructor(url, options) {
      let target = url;
      const urlStr = typeof url === 'string' ? url : typeof URL !== 'undefined' && url instanceof URL ? url.href : '';
      const isModule = !!(options && options.type === 'module');
      const isInline = !!(urlStr && (/^data:/i.test(urlStr) || (/^blob:/i.test(urlStr) && isTwitchBlob(urlStr))));

      if (isInline && !isModule) {
        try {
          const source = readSync(urlStr);
          if (source && !source.includes('__twitchphobePatched')) {
            const bootstrap = `(${workerFn.toString()})();\n`;
            target = URL.createObjectURL(new Blob([bootstrap, source], { type: 'text/javascript' }));
          }
        } catch {
          target = url;
        }
      }

      super(target, options);
    }
  };

  /* --- Cosmetic cleanup: strip "subscribers only" preview badges -----------
     Coalesced to at most once per animation frame so Twitch's rapid DOM updates
     never trigger a layout thrash. */
  if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    const RESTRICTION =
      '.video-preview-card-restriction, .sub-only-vod, [data-a-target="sub-only-vod"]';

    let queued = false;
    const clean = () => {
      queued = false;
      const els = document.querySelectorAll(RESTRICTION);
      for (let i = 0; i < els.length; i++) els[i].remove();
    };

    const startWatching = () => {
      clean();
      if (typeof MutationObserver !== 'function') return;
      new MutationObserver(() => {
        if (!queued) {
          queued = true;
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(clean);
          else setTimeout(clean, 16);
        }
      }).observe(document, { childList: true, subtree: true });
    };

    if (document.body) startWatching();
    else if (typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', startWatching, { once: true });
    }
  }
})();
