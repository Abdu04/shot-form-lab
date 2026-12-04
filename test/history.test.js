import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseShots, loadShots, saveShot, clearShots, trends } from '../src/history.js';
import { grade } from '../src/scoring.js';
import { ms } from './fixtures/readings.js';

const fakeStorage = () => { const map = new Map(); return { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) }; };
const brokenStorage = { getItem: () => null, setItem() { throw new Error('QuotaExceededError'); } };

test('trends: mean, spread and hits per metric; an ungraded shot leaves a gap, not a zero', () => {
  const hist = trends([{ at: 1, v: { knee: 120, guideHand: 40 } }, { at: 2, v: { knee: 140 } }, { at: 3, v: { knee: 130 } }], grade(ms(), 45, 'right'));
  assert.deepEqual(hist.map(t => t.metric.id), ['knee', 'guideHand']);
  assert.deepEqual([hist[0].n, hist[0].mean, hist[0].sd, hist[0].hits], [3, 130, 10, 2]);
  assert.deepEqual(hist[1].pts, [[0, 40]]);
  assert.ok(isNaN(hist[1].sd) && hist[1].hits === 0);
});

test('parseShots drops malformed entries and migrates name-keyed shots', () => {
  assert.deepEqual(parseShots('{'), []); assert.deepEqual(parseShots('"x"'), []);
  assert.deepEqual(parseShots('[1,{"at":2},{"at":3,"v":{"knee":"a","lean":4}}]'), [{ at: 3, v: { lean: 4 } }]);
  assert.deepEqual(parseShots('[{"at":1,"v":{"Knee bend at the dip":120}}]'), [{ at: 1, v: { knee: 120 } }]);
});

test('saveShot keeps one entry per clip, rounds, caps at 50 and reports failures', () => {
  const st = fakeStorage(), metrics = grade(ms({ hold: 0.4567 }), 45, 'right');
  saveShot(st, 1, metrics); saveShot(st, 1, metrics);
  assert.equal(loadShots(st).length, 1);
  assert.equal(loadShots(st)[0].v.hold, 0.46);
  for (let i = 2; i <= 51; i++) saveShot(st, i, metrics);
  assert.deepEqual([loadShots(st).length, loadShots(st)[0].at], [50, 2]);
  assert.deepEqual(saveShot(brokenStorage, 1, metrics), { ok: false, error: "Couldn't save this shot on this device (storage is full or blocked), so it isn't in your trends." });
  assert.ok(clearShots(st) && st.getItem('shots') === null);
});
