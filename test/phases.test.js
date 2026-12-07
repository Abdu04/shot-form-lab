import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { track, series } from '../src/kinematics.js';
import { findMoments, cameraView } from '../src/phases.js';
import { analyze } from '../src/analyze.js';
import { shot, DT } from './fixtures/shot.js';

const find = (opts, hand = 'right') => findMoments(series(track(shot(opts)), hand, DT), hand, DT);
const view = (opts, hand = 'right') => {
  const K = track(shot(opts)), { moments } = findMoments(series(K, hand, DT), hand, DT);
  return cameraView(K, hand, moments.dip, moments.release);
};

test('key moments land where the synthetic shot puts them', () => {
  const m = find({}).moments;
  assert.ok(Math.abs(m.dip * DT - 0.35) < 0.07, `dip at ${m.dip * DT}`);
  assert.ok(Math.abs(m.set * DT - 0.5) < 0.07, `set at ${m.set * DT}`);
  assert.ok(Math.abs(m.release * DT - 0.7) < 0.07, `release at ${m.release * DT}`);
});

test('jitter plus every 7th frame missing moves the moments by only a few frames', () => {
  const g = find({}).moments, n = find({ noise: 0.02, drop: 7 }).moments;
  assert.ok(Math.abs(n.release - g.release) <= 2 && Math.abs(n.set - g.set) <= 2 && Math.abs(n.dip - g.dip) <= 3,
    `noisy phases ${n.dip}/${n.set}/${n.release} vs ${g.dip}/${g.set}/${g.release}`);
});

test('picking the wrong hand (or a mirrored video) says which hand to switch to', () => {
  assert.match(find({ mirror: true, yaw: 135 }).error, /switch to Left-handed/);
});

test('camera angle is read back from the shoulder and hip lines', () => {
  const diag = view({}), side = view({ yaw: 0 });
  assert.ok(Math.abs(diag.view - 45) <= 8 && Math.abs(side.view - 90) <= 8, `view ${diag.view} / ${side.view}`);
  assert.ok(diag.known && side.known);
});

test('a right-hander filmed from the guide-hand side is told to move the camera', () => {
  assert.ok(view({ yaw: 135 }).warnings.some(w => /guide-hand side/.test(w)));
});

test('an unreadable camera angle is reported instead of silently assumed', () => {
  const blind = analyze(shot({ hide: [11, 23] }), 'right', DT);
  assert.equal(blind.error, undefined);
  assert.ok(Number.isNaN(blind.view));
  assert.ok(blind.warnings.includes('Camera angle unclear, so margins assume 45°. Keep both shoulders and hips in frame.'));
});

// The follow-through hold. The ball often leaves before the arm is fully straight; the synthetic shot is near full
// extension one frame after its release, real shots can take a few more. These edit one shot's per-frame signals.
const base = () => { const s = series(track(shot({})), 'right', DT), m = findMoments(s, 'right', DT); return { s, m: 'moments' in m ? m.moments : null }; };
const hold = (/** @type {import('../src/contracts.js').Series} */ s) => { const r = findMoments(s, 'right', DT); assert.ok('moments' in r); return r.moments; };

test('the hold is timed from the release even when the arm is still straightening as the ball leaves', () => {
  const { s, m } = base();
  assert.ok(m);
  // still opening, but short of "near full extension" (eMax − 15°), for two frames after the release
  assert.ok(s.elbow[m.release] < m.eMax - 20);
  s.elbow[m.release + 1] = m.eMax - 20; s.elbow[m.release + 2] = m.eMax - 17;
  const h = hold(s);
  assert.equal(h.release, m.release);
  assert.ok(Math.abs(h.held - m.held) < 1e-9, `held ${h.held.toFixed(2)} s, ${m.held.toFixed(2)} s without the slow finish`);
});

test('one shaky frame in the follow-through does not end the hold; a real drop does', () => {
  const { s, m } = base();
  assert.ok(m);
  const blip = series(track(shot({})), 'right', DT);
  blip.elbow[m.release + 5] = m.eMax - 40;
  assert.ok(Math.abs(hold(blip).held - m.held) < 1e-9, 'a single frame under 0.1 s');
  for (let i = m.release + 5; i < s.elbow.length; i++) s.elbow[i] = m.eMax - 40; // the arm comes down and stays down
  const h = hold(s);
  assert.equal(h.hold, m.release + 4);
  assert.equal(h.cut, false);
});

test('an arm that bends again after the release and only straightens much later holds for no time', () => {
  // guards the fix above: "still straightening" must not walk on through an arm that is coming down
  const { s, m } = base();
  assert.ok(m);
  for (let k = 1; k <= 8; k++) s.elbow[m.release + k] = s.elbow[m.release] - 4 * k;
  assert.equal(hold(s).held, 0);
});

test('a clip that ends inside a short dip is cut, not a dropped arm', () => {
  const { s, m } = base();
  assert.ok(m);
  // the clip ends while the arm is still up, its last two frames dipping
  const end = m.hold + 1;
  for (const k of /** @type {(keyof typeof s)[]} */ (Object.keys(s))) s[k] = s[k].slice(0, end);
  s.elbow[end - 2] = s.elbow[end - 1] = m.eMax - 40;
  const h = hold(s);
  assert.equal(h.hold, end - 3);
  assert.equal(h.cut, true);
});

// Real poses: MediaPipe on the "Try a sample shot" clip (Mixkit 44461, free license, samples/). His arm is still
// opening as the ball leaves, and he holds the finish for about 0.6 s in the video; this read 0.00 s before.
// Compact form: lm = [x, y, visibility], w = [x, y, z, visibility].
const sample = JSON.parse(readFileSync(new URL('./fixtures/mixkit-44461.json', import.meta.url), 'utf8')).map(f => ({ t: f.t,
  lm: f.lm.map(([x, y, visibility]) => ({ x, y, z: 0, visibility })), w: f.w.map(([x, y, z, visibility]) => ({ x, y, z, visibility })) }));

test('real shot: the follow-through reads about as long as the video shows, and passes', () => {
  const r = analyze(sample, 'right', DT);
  assert.ok('metrics' in r, 'error' in r ? r.error : '');
  const h = r.metrics.find(m => m.id === 'hold');
  assert.ok(h && h.v >= 0.5 && h.v <= 0.8, `hold ${h?.v}`);
  assert.equal(h.status, 'ok');
});
