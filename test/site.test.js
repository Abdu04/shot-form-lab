// The page itself: it loads nothing from another site (so "never leaves your phone" holds for every request),
// it can be installed to the Home Screen, and it says so plainly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const code = html.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('the page loads nothing from another site', () => {
  const external = [...code.matchAll(/(?:\b(?:src|href)\s*=\s*["']?|url\(\s*["']?|@import\s+["'])(?:https?:)?\/\/[^"')\s>]+/gi)].map(m => m[0]);
  assert.deepEqual(external, []);
});

test('the page links its manifest and icons', () => {
  assert.match(code, /<link rel="manifest" href="manifest\.webmanifest">/);
  assert.match(code, /<link rel="icon" href="icons\/icon\.svg" type="image\/svg\+xml">/);
  assert.match(code, /<link rel="apple-touch-icon" href="icons\/apple-touch-icon\.png">/);
  for (const f of ['icons/icon.svg', 'icons/apple-touch-icon.png']) assert.ok(fs.existsSync(path.join(root, f)), f);
});

test('the manifest makes an installable app whose icons all exist', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
  assert.equal(m.theme_color, '#0B0E14');
  assert.equal(m.background_color, '#0B0E14');
  assert.ok(m.name && m.short_name);
  for (const i of m.icons) assert.ok(fs.existsSync(path.join(root, i.src)), i.src);
  assert.ok(m.icons.some(i => i.purpose === 'maskable'));
  for (const size of ['192x192', '512x512']) assert.ok(m.icons.some(i => i.sizes === size && i.purpose !== 'maskable'), size);
});

test('the font is served from this site', () => {
  assert.match(code, /@font-face\s*{[^}]*font-family:\s*Archivo[^}]*url\(["']?fonts\/[^)]+\.woff2/);
  const [, file] = /url\(["']?(fonts\/[^"')]+)/.exec(code) ?? [];
  assert.ok(file && fs.existsSync(path.join(root, file)), file);
});

test('the privacy promise is on the page, word for word', () => {
  assert.ok(html.includes("Your video never leaves your phone. It's analyzed right here, and nothing is uploaded."));
});
