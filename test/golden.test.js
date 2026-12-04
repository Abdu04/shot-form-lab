// Behaviour pin for the refactor: today's analysis of 14 synthetic shots, compared field by field.
// Regenerate only on purpose: UPDATE_GOLDEN=1 node --test test/golden.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyze } from '../src/analyze.js';
import { shot, DT } from './fixtures/shot.js';

const FILE = new URL('./golden.json', import.meta.url);
const CASES = {
  good: [{}, 'right'], guideBadNoDip: [{ guideBad: true, noDip: true }, 'right'], shortArmSide: [{ eTop: 152, yaw: 0 }, 'right'],
  noisy: [{ noise: 0.02, drop: 7 }, 'right'], side: [{ yaw: 0 }, 'right'], hiddenGuide: [{ guideBad: true, hide: [13, 15, 19] }, 'right'],
  shortArm45: [{ eTop: 152 }, 'right'], front: [{ yaw: 90 }, 'right'], lefty: [{ mirror: true, yaw: 135 }, 'left'],
  wrongHand: [{ mirror: true, yaw: 135 }, 'right'], filmedGuideSide: [{ yaw: 135 }, 'right'], pushNoDip: [{ noDip: true, eSet: 112, yaw: 0 }, 'right'],
  pushSide: [{ eSet: 112, yaw: 0 }, 'right'], pushGuide: [{ noDip: true, eSet: 112, guideBad: true, yaw: 0 }, 'right'],
};
const round2 = v => Math.round(v * 100) / 100;
const project = r => {
  if (r.error) return { error: r.error };
  const { dip, set, release, apex, snap } = r.moments ?? r;
  return { moments: { dip, set, release, apex, snap }, view: r.view, warnings: r.warnings,
    metrics: r.metrics.map(m => [m.name, m.status, round2(m.v), m.shown, m.gap ?? null, m.margin, m.conf]),
    focus: r.focus.map(m => m.name) };
};
// JSON round trip so NaN compares as null on both sides
const now = () => JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(CASES).map(([k, [o, h]]) => [k, project(analyze(shot(o), h, DT))]))));

test('analysis matches the golden snapshot', () => {
  if (process.env.UPDATE_GOLDEN) return fs.writeFileSync(FILE, JSON.stringify(now(), null, 1) + '\n');
  assert.deepEqual(now(), JSON.parse(fs.readFileSync(FILE, 'utf8')));
});
