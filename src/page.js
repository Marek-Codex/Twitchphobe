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
