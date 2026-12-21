/* ============================================================================
 * scripts/test.js — standalone Node vm test suite (no browser, no network)
 *
 * Usage: node scripts/test.js
 * ==========================================================================*/
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { buildUserscript } = require('./build');

const root = path.resolve(__dirname, '..');
const vodSrc = fs.readFileSync(path.join(root, 'src', 'vod.js'), 'utf8');
const pageSrc = fs.readFileSync(path.join(root, 'src', 'page.js'), 'utf8');

let pass = 0;
let fail = 0;
const ok = (name, cond, detail) => {
  if (cond) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

class MockResponse {
  constructor(body, init) {
    this._body = body;
    this.status = init && init.status != null ? init.status : 200;
    this.ok = this.status >= 200 && this.status < 300;
    this.headers = (init && init.headers) || { 'Content-Type': 'application/vnd.apple.mpegurl' };
    this.url = '';
    this.redirected = false;
    this.type = 'cors';
  }
  clone() {
    const r = new MockResponse(this._body, { status: this.status, headers: this.headers });
    r.url = this.url;
    r.redirected = this.redirected;
    r.type = this.type;
    return r;
  }
  async text() {
    return this._body;
  }
  async json() {
    return JSON.parse(this._body);
  }
}

function createWorkerSandbox({ fetchHandler }) {
  const sb = {
    console: { info() {}, log() {}, warn() {}, error() {} },
    URL,
    Request: class { constructor(u) { this.url = u; } },
    Response: MockResponse,
    Uint8Array,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
    Map,
    Set,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    RegExp,
    Error,
    Promise,
    self: null
  };
  sb.self = { fetch: fetchHandler };
  vm.createContext(sb);
  vm.runInContext(vodSrc, sb);
  return { sb };
}

function createPageSandbox({ locationHref, withVod = true }) {
  const loc = new URL(locationHref);
  const createdBlobs = [];
  class NativeWorker {
    constructor(u, o) { this.url = u; this.options = o; }
  }
  class FakeXHR {
    open() {}
    overrideMimeType() {}
    send() { this.responseText = '/* twitch worker */'; }
  }
  const sb = {
    console: { info() {}, log() {}, warn() {}, error() {} },
    URL,
    Blob: class Blob { constructor(parts) { this.parts = parts; createdBlobs.push(parts.join('')); } },
    XMLHttpRequest: FakeXHR,
    location: loc,
    Promise, Object, Array, String, JSON, Date, RegExp
  };
  sb.URL.createObjectURL = () => 'blob:patched';
  sb.window = sb;
  sb.window.Worker = NativeWorker;
  vm.createContext(sb);
  if (withVod) vm.runInContext(vodSrc, sb);
  vm.runInContext(pageSrc, sb);
  return { sb, NativeWorker, createdBlobs };
}

(async () => {
  /* ---- TEST 1: Usher v1 & v2 403 synthesis + codec probes + metadata ------ */
  {
    let wrappedFetchCalls = 0;
    const { sb } = createWorkerSandbox({
      fetchHandler: async (url, init) => {
        if (url === 'https://usher.ttvnw.net/vod/v2/999001.m3u8?nauth=x') {
          const r = new MockResponse('forbidden', { status: 403 });
          r.url = url;
          return r;
        }
        if (url === 'https://usher.ttvnw.net/vod/999002.m3u8?nauth=x') {
          const r = new MockResponse('forbidden', { status: 403 });
          r.url = url;
          return r;
        }
        if (url === 'https://gql.twitch.tv/gql') {
          const body = JSON.parse(init.body);
          return new MockResponse(JSON.stringify({
            data: {
              video: {
                broadcastType: 'ARCHIVE',
                createdAt: '2026-10-01T00:00:00Z',
                seekPreviewsURL: `https://d123.cloudfront.net/abc_${body.variables.id}/storyboards/999-info.json`,
                owner: { login: 'teststreamer' }
              }
            }
          }), { status: 200 });
        }
        // 1080p60 = TS (H.264), chunked = fMP4 HEVC (with Range returning 403 to test fallback)
        if (url.endsWith('/chunked/index-dvr.m3u8')) {
          return new MockResponse('#EXTM3U\n0.mp4', { status: 200 });
        }
        if (url.endsWith('/chunked/init-0.mp4')) {
          if (init && init.headers && init.headers.Range) {
            return new MockResponse('', { status: 403 });
          }
          return new MockResponse('...ftyphev1...', { status: 200 });
        }
        if (url.endsWith('/1080p60/index-dvr.m3u8')) {
          return new MockResponse('#EXTM3U\n0.ts', { status: 200 });
        }
        return new MockResponse('', { status: 404 });
      }
    });

    // Spy on wrapped self.fetch to prove internal probes use nativeFetch (no recursion).
    const wrapped = sb.self.fetch;
    sb.self.fetch = (...args) => { wrappedFetchCalls++; return wrapped(...args); };

    const v2Url = 'https://usher.ttvnw.net/vod/v2/999001.m3u8?nauth=x';
    const v2Res = await sb.self.fetch(v2Url);
    const v2Text = await v2Res.text();

    ok('usher v2 403 returns synthesized 200 playlist with response.url',
      v2Res.status === 200 && v2Res.url === v2Url);
    ok('v2 playlist keeps USER-IP & descending bandwidth ladder',
      v2Text.includes('USER-IP="127.0.0.1"') &&
      v2Text.includes('BANDWIDTH=12000000') &&
      v2Text.includes('BANDWIDTH=6500000'));
    ok('v2 playlist detects HEVC (with Range fallback) and H.264 TS',
      v2Text.includes('CODECS="hev1.1.6.L93.B0,mp4a.40.2"') &&
      v2Text.includes('CODECS="avc1.4D001E,mp4a.40.2"'));
    ok('v2 playlist emits STABLE-VARIANT-ID format',
      v2Text.includes('STABLE-VARIANT-ID="chunked"'));
    ok('internal net probes use nativeFetch (zero recursion through wrapped fetch)',
      wrappedFetchCalls === 1);

    const v1Res = await sb.self.fetch('https://usher.ttvnw.net/vod/999002.m3u8?nauth=x');
    const v1Text = await v1Res.text();
    ok('usher v1 403 emits EXT-X-MEDIA legacy format',
      v1Res.status === 200 && v1Text.includes('#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="chunked"'));
  }

  /* ---- TEST 2: Post-2023 upload vs pre-2023 upload vs highlight URLs ------ */
  {
    const seenUrls = [];
    const { sb } = createWorkerSandbox({
      fetchHandler: async (url, init) => {
        seenUrls.push(url);
        if (url.startsWith('https://usher.ttvnw.net/vod/')) {
          return new MockResponse('forbidden', { status: 403 });
        }
        if (url === 'https://gql.twitch.tv/gql') {
          const id = JSON.parse(init.body).variables.id;
          const map = {
            '111': { broadcastType: 'UPLOAD', createdAt: '2026-10-01T00:00:00Z' },
            '222': { broadcastType: 'UPLOAD', createdAt: '2022-05-01T00:00:00Z' },
            '333': { broadcastType: 'HIGHLIGHT', createdAt: '2026-10-01T00:00:00Z' }
          };
          return new MockResponse(JSON.stringify({
            data: {
              video: {
                ...map[id],
                seekPreviewsURL: `https://d999.cloudfront.net/spec${id}/storyboards/${id}.json`,
                owner: { login: 'creator' }
              }
            }
          }), { status: 200 });
        }
        if (url.endsWith('.m3u8')) return new MockResponse('#EXTM3U\n0.ts', { status: 200 });
        return new MockResponse('', { status: 404 });
      }
    });

    await sb.self.fetch('https://usher.ttvnw.net/vod/111.m3u8');
    await sb.self.fetch('https://usher.ttvnw.net/vod/222.m3u8');
    await sb.self.fetch('https://usher.ttvnw.net/vod/333.m3u8');

    ok('post-2023 upload (>7d old) uses modern /{specialId}/{key}/index-dvr.m3u8',
      seenUrls.includes('https://d999.cloudfront.net/spec111/chunked/index-dvr.m3u8'));
    ok('pre-2023 upload uses legacy /{login}/{vodId}/{specialId}/{key}/index-dvr.m3u8',
      seenUrls.includes('https://d999.cloudfront.net/creator/222/spec222/chunked/index-dvr.m3u8'));
    ok('highlight uses highlight-{vodId}.m3u8',
      seenUrls.includes('https://d999.cloudfront.net/spec333/chunked/highlight-333.m3u8'));
  }

  /* ---- TEST 3: CloudFront -unmuted rewrite & clean/non-200 passthrough ---- */
  {
    const mutedUrl = 'https://d123.cloudfront.net/abc/chunked/index-dvr.m3u8';
    const cleanUrl = 'https://d123.cloudfront.net/def/chunked/index-dvr.m3u8';
    const errUrl = 'https://d123.cloudfront.net/err/chunked/index-dvr.m3u8';
    const cleanResp = new MockResponse('#EXTM3U\n0-muted.ts', { status: 200 });
    const errResp = new MockResponse('nope', { status: 404 });

    const { sb } = createWorkerSandbox({
      fetchHandler: async (url) => {
        if (url === mutedUrl) {
          const r = new MockResponse('#EXTM3U\n0-unmuted.ts\n1-unmuted.ts', { status: 200 });
          r.url = mutedUrl;
          return r;
        }
        if (url === cleanUrl) return cleanResp;
        if (url === errUrl) return errResp;
        throw new Error(`unexpected fetch: ${url}`);
      }
    });

    const outMuted = await sb.self.fetch(mutedUrl);
    const outMutedText = await outMuted.text();
    ok('CloudFront playlist rewrites -unmuted to -muted and preserves url',
      outMuted.status === 200 &&
      outMuted.url === mutedUrl &&
      !outMutedText.includes('-unmuted') &&
      outMutedText.includes('0-muted.ts'));

    const outClean = await sb.self.fetch(cleanUrl);
    ok('CloudFront playlist without -unmuted returns original Response reference', outClean === cleanResp);

    const outErr = await sb.self.fetch(errUrl);
    ok('CloudFront non-200 response passes through untouched', outErr === errResp);
  }

  /* ---- TEST 4: Usher 200 (public VOD) passes through untouched ------------ */
  {
    const pubUrl = 'https://usher.ttvnw.net/vod/v2/555.m3u8';
    const pubResp = new MockResponse('#EXTM3U\npublic', { status: 200 });
    const { sb } = createWorkerSandbox({
      fetchHandler: async (url) => {
        if (url === pubUrl) return pubResp;
        throw new Error(`unexpected fetch: ${url}`);
      }
    });
    const out = await sb.self.fetch(pubUrl);
    ok('public VOD (Usher 200) returns original Response reference', out === pubResp);
  }

  /* ---- TEST 5: page.js inline blob (no importScripts) & guards ------------ */
  {
    const { sb, NativeWorker, createdBlobs } = createPageSandbox({
      locationHref: 'https://www.twitch.tv/videos/12345'
    });
    ok('page.js wraps window.Worker', sb.window.Worker !== NativeWorker);
    const wStr = new sb.window.Worker('blob:https://www.twitch.tv/w1');
    const wUrl = new sb.window.Worker(new URL('blob:https://www.twitch.tv/w2'));
    const wMod = new sb.window.Worker('blob:https://www.twitch.tv/w3', { type: 'module' });
    const wOther = new sb.window.Worker('blob:https://other.example/w4');
    ok('page.js patches string & URL Twitch blob workers', wStr.url === 'blob:patched' && wUrl.url === 'blob:patched');
    ok('page.js skips module & non-Twitch workers',
      wMod.url === 'blob:https://www.twitch.tv/w3' && wOther.url === 'blob:https://other.example/w4');
    ok('worker blob inlines twitchphobeWorker with NO importScripts',
      createdBlobs.length === 2 &&
      createdBlobs[0].includes('function twitchphobeWorker()') &&
      !createdBlobs[0].includes('importScripts'));

    const noop = createPageSandbox({ locationHref: 'https://www.twitch.tv/x', withVod: false });
    ok('page.js bails cleanly without window.__twitchphobeWorker', noop.sb.window.Worker === noop.NativeWorker);
  }

  /* ---- TEST 6: Userscript build is in sync and parses cleanly ------------- */
  {
    const userPath = path.join(root, 'userscript', 'Twitchphobe.user.js');
    const committed = fs.existsSync(userPath) ? fs.readFileSync(userPath, 'utf8').replace(/\r\n/g, '\n') : '';
    const generated = buildUserscript().replace(/\r\n/g, '\n');
    let parsesOk = false;
    try {
      new vm.Script(generated);
      parsesOk = true;
    } catch {
      parsesOk = false;
    }
    ok('userscript/Twitchphobe.user.js matches scripts/build.js output', committed === generated);
    ok('userscript/Twitchphobe.user.js parses with zero syntax errors', parsesOk);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((err) => {
  console.error('test suite error:', err);
  process.exit(1);
});
