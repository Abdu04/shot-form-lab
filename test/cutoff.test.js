// Real clips are rarely framed like the synthetic shot: too short, body cut off by the frame edge, or half out of view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { framing } from '../src/framing.js';
import { shot, DT } from './fixtures/shot.js';

const get = (r, id) => r.metrics.find(m => m.id === id);
const LOWER_BODY = [23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
const FEET = [27, 28, 29, 30, 31, 32];
/** moves the image landmarks `ids` by (dx, dy) in every frame, leaving world landmarks alone */
const shift = (frames, ids, dx, dy) => frames.map(f => (f.lm ? { ...f, lm: f.lm.map((p, j) => (ids.includes(j) ? { ...p, x: p.x + dx, y: p.y + dy } : p)) } : f));

test('a clip too short to hold a shot says so instead of blaming the framing', () => {
  const r = analyze(shot().slice(0, 8), 'right', DT);
  assert.match(r.error, /0\.3 s long, too short/);
  assert.doesNotMatch(r.error, /No player found/);
});

test('an upper-body close-up still grades the arm instead of crashing', () => {
  const r = analyze(shot({ hide: LOWER_BODY }), 'right', DT);
  assert.ok(!('error' in r), r.error);
  assert.equal(r.moments.dip, -1);
  assert.equal(get(r, 'setElbow').status, 'ok');
  assert.equal(get(r, 'knee').status, 'na');
  assert.equal(get(r, 'timing').status, 'na');
  assert.ok(r.warnings.some(w => /Hips and legs/.test(w)), r.warnings.join(' | '));
  assert.ok(!r.warnings.some(w => /found from your knee angle/.test(w)), 'no knee fallback when the knees are hidden too');
});

test('feet out of view skip jump timing for that reason, not as a set shot', () => {
  const t = get(analyze(shot({ hide: FEET }), 'right', DT), 'timing');
  assert.equal(t.status, 'na');
  assert.match(t.tip, /feet/);
  assert.doesNotMatch(t.tip, /set shot/);
});

test('framing: a well-framed shot raises nothing', () => {
  assert.deepEqual(framing(shot(), 'right'), []);
  assert.deepEqual(analyze(shot(), 'right', DT).warnings, []);
});

test('framing: the shooting hand leaving the top of the frame is reported', () => {
  const frames = shift(shot(), [16, 20], 0, -0.9);
  assert.equal(framing(frames, 'left').length, 0, 'the guide hand is a different joint');
  const w = analyze(frames, 'right', DT).warnings;
  assert.ok(w.some(x => /hand left the top of the frame/.test(x)), w.join(' | '));
});

test('framing: feet below the frame and a body past the side edge are reported', () => {
  assert.match(framing(shift(shot(), FEET, 0, 0.3), 'right').join(' '), /Feet were cut off at the bottom/);
  assert.match(framing(shift(shot(), [...Array(33).keys()], 0.6, 0), 'right').join(' '), /side of the frame/);
});

test('framing: a joint out of frame for a single frame is a glitch, not a cut-off', () => {
  const frames = shot().map((f, i) => (i === 20 ? shift([f], [16], 0, -0.9)[0] : f));
  assert.deepEqual(framing(frames, 'right'), []);
});

test('a failed analysis carries the framing hint that explains it', () => {
  const still = shift(shot().slice(0, 1), [16, 20], 0, -0.9)[0];
  const r = analyze(Array.from({ length: 40 }, (_, i) => ({ ...still, t: i * DT })), 'right', DT);
  assert.match(r.error, /^The shooting arm never went from bent to straight/);
  assert.match(r.error, /hand left the top of the frame/);
});
