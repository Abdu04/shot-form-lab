// Browsers re-check a page on reload but keep its scripts cached for a while (GitHub Pages allows 10 minutes), so right
// after an update a reload could run last version's modules inside the new page; that froze the video once. So
// index.html loads every module at a URL carrying a hash of its contents, through an import map: change a file and its
// URL changes with it. After editing src/ or vendor/vision_bundle.mjs, re-stamp: UPDATE_STAMPS=1 node --test test/stamps.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..'), page = path.join(root, 'index.html');
const ENTRY = 'src/app.js'; // loaded by the page's own script tag; import maps only cover imports
const modules = [...fs.readdirSync(path.join(root, 'src')).filter(f => f.endsWith('.js')).sort().map(f => `src/${f}`), 'vendor/vision_bundle.mjs'];
const stamp = (/** @type {string} */ f) => `${f}?v=${createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex').slice(0, 10)}`;
const block = () => `<script type="importmap">\n${JSON.stringify({ imports: Object.fromEntries(
  modules.filter(f => f !== ENTRY).map(f => [`./${f}`, `./${stamp(f)}`])) }, null, 1)}\n</script>\n<script type="module" src="${stamp(ENTRY)}"></script>`;
// the stamped block, or before the first stamping just the entry script
const STAMPED = /(?:<script type="importmap">[\s\S]*?<\/script>\n)?<script type="module" src="src\/app\.js[^"]*"><\/script>/;

test('index.html loads each module at a URL stamped with its contents', () => {
  const html = fs.readFileSync(page, 'utf8');
  assert.match(html, STAMPED, 'index.html should load src/app.js with a module script tag');
  if (process.env.UPDATE_STAMPS) return fs.writeFileSync(page, html.replace(STAMPED, block()));
  assert.ok(html.includes(block()), 'module stamps are out of date: run UPDATE_STAMPS=1 node --test test/stamps.test.js');
});
