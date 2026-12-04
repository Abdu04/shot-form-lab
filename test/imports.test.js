// GitHub Pages is case-sensitive and Windows isn't: an import like './Analyze.js' works locally and 404s live.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const walk = d => fs.readdirSync(d, { withFileTypes: true })
  .flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
const files = [path.join(root, 'index.html'), ...(fs.existsSync(path.join(root, 'src')) ? walk(path.join(root, 'src')) : [])];
const specifiers = text => [
  ...[...text.matchAll(/(?:from\s*|import\s*\(\s*)['"](\.\.?\/[^'"]+)['"]/g)].map(m => m[1]),
  ...[...text.matchAll(/\ssrc="([^"]+)"/g)].map(m => m[1].split('?')[0]).filter(s => !s.includes('://')), // ?v= cache stamps aren't part of the path
];
// every segment must match a real directory entry exactly, which existsSync alone doesn't check on Windows
const exactCase = abs => path.relative(root, abs).split(path.sep)
  .every((seg, i, all) => fs.readdirSync(path.join(root, ...all.slice(0, i))).includes(seg));

test('every relative import resolves to a file with exact letter case', () => {
  for (const f of files)
    for (const s of specifiers(fs.readFileSync(f, 'utf8'))) {
      const abs = path.resolve(path.dirname(f), s);
      assert.ok(fs.existsSync(abs) && exactCase(abs), `${path.relative(root, f)} imports ${s}`);
    }
});
