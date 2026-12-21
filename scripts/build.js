/* ============================================================================
 * scripts/build.js — builds userscript/Twitchphobe.user.js from src/
 *
 * Single source of truth: reads manifest.json (name/version/description),
 * src/vod.js, and src/page.js, and concatenates them directly into one
 * self-contained userscript. Zero remote imports, zero placeholders, zero drift.
 *
 * Usage:
 *   node scripts/build.js          # regenerate userscript/Twitchphobe.user.js
 *   node scripts/build.js --check  # exit 1 if the committed userscript is stale
 * ==========================================================================*/
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const readUtf8 = (p) => fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');

function buildUserscript() {
  const manifest = JSON.parse(readUtf8(path.join(root, 'manifest.json')));
  const vodSrc = readUtf8(path.join(root, 'src', 'vod.js'));
  const pageSrc = readUtf8(path.join(root, 'src', 'page.js'));

  const rawUrl = 'https://raw.githubusercontent.com/Marek-Codex/Twitchphobe/main/userscript/Twitchphobe.user.js';
  const iconUrl = 'https://raw.githubusercontent.com/Marek-Codex/Twitchphobe/main/icons/icon128.png';

  const header = [
    '// ==UserScript==',
    `// @name         ${manifest.name}`,
    '// @namespace    https://github.com/Marek-Codex/Twitchphobe',
    `// @version      ${manifest.version}`,
    `// @description  ${manifest.description}`,
    '// @author       Marek-Codex',
    '// @match        *://*.twitch.tv/*',
    `// @icon         ${iconUrl}`,
    `// @updateURL    ${rawUrl}`,
    `// @downloadURL  ${rawUrl}`,
    '// @grant        none',
    '// @inject-into  page',
    '// @run-at       document-start',
    '// @all-frames   true',
    '// @license      Apache-2.0',
    '// ==/UserScript==',
    '',
    '// GENERATED FILE — do not edit by hand. Edit src/vod.js or src/page.js',
    '// and run: node scripts/build.js',
    ''
  ].join('\n');

  return `${header}${vodSrc}\n${pageSrc}`;
}

if (require.main === module) {
  const dest = path.join(root, 'userscript', 'Twitchphobe.user.js');
  const built = buildUserscript();
  const checkOnly = process.argv.includes('--check');

  if (checkOnly) {
    if (!fs.existsSync(dest)) {
      console.error('userscript/Twitchphobe.user.js is missing. Run: node scripts/build.js');
      process.exit(1);
    }
    const current = readUtf8(dest).replace(/\r\n/g, '\n');
    const expected = built.replace(/\r\n/g, '\n');
    if (current !== expected) {
      console.error('userscript/Twitchphobe.user.js is out of date. Run: node scripts/build.js');
      process.exit(1);
    }
    console.log('ok   userscript/Twitchphobe.user.js is up to date');
    process.exit(0);
  }

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, built, 'utf8');
  console.log(`Built userscript/Twitchphobe.user.js (${Buffer.byteLength(built, 'utf8')} bytes)`);
}

module.exports = { buildUserscript };
