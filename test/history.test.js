import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseShots, loadShots, saveShot, removeShot, clearShots, trends } from '../src/history.js';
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
  assert.deepEqual(saveShot(brokenStorage, 1, metrics), { ok: false, error: "This shot couldn't be saved on this device (storage is full or blocked), so it isn't in your trends." });
  assert.ok(clearShots(st) && st.getItem('shots') === null);
});

// storage shared with other sites on the same origin (all of a user's GitHub Pages projects) can fill up from elsewhere
const fullStorage = (maxChars, shots) => {
  const map = new Map([['shots', shots]]);
  return { getItem: k => map.get(k) ?? null, setItem(k, v) { if (String(v).length > maxChars) throw new Error('QuotaExceededError'); map.set(k, String(v)); } };
};

test('a full storage drops the oldest shots to make room for the new one', () => {
  const big = fakeStorage(), metrics = grade(ms(), 45, 'right');
  for (let i = 1; i <= 40; i++) saveShot(big, i, metrics);
  const st = fullStorage(big.getItem('shots').length / 3, big.getItem('shots'));
  const r = saveShot(st, 41, metrics);
  assert.equal(r.ok, true);
  assert.ok(r.dropped > 0 && r.shots.length === 41 - r.dropped, `dropped ${r.dropped}, kept ${r.shots.length}`);
  assert.equal(r.shots.at(-1).at, 41, 'the new shot is kept');
  assert.equal(r.shots[0].at, r.dropped + 1, 'the oldest go first');
});

test('blocked storage reports the failure once, without dropping anything', () => {
  let tries = 0; const blocked = { getItem: () => null, setItem() { tries++; throw new Error('SecurityError'); } };
  assert.equal(saveShot(blocked, 1, grade(ms(), 45, 'right')).ok, false);
  assert.ok(tries <= 8, `${tries} writes`);
});

test('corrupted history: a runaway list is cut to the newest MAX_SHOTS on load', () => {
  const raw = JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ at: i, v: { knee: 120 } })));
  const shots = parseShots(raw);
  assert.deepEqual([shots.length, shots[0].at, shots.at(-1).at], [50, 4950, 4999]);
});

test('one shot can be left out of the trends and put back', () => {
  const st = new Map(), storage = { getItem: k => st.get(k) ?? null, setItem: (k, v) => st.set(k, v) }, metrics = grade(ms(), 45, 'right');
  for (const at of [1, 2, 3]) saveShot(storage, at, metrics);
  assert.ok(removeShot(storage, 2));
  assert.deepEqual(loadShots(storage).map(s => s.at), [1, 3]);
  saveShot(storage, 2, metrics);
  assert.deepEqual(loadShots(storage).map(s => s.at), [1, 3, 2], 'put back as the newest');
  assert.equal(removeShot({ getItem: () => null, setItem: () => { throw new Error('blocked'); } }, 1), false);
});
