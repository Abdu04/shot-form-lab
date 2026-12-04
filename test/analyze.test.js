// End-to-end checks on synthetic shots (see fixtures/shot.js). Run: node --test
import assert from 'node:assert/strict';
import { analyze, angle, sg, trends } from '../analyze.js';
import { shot, DT as dt } from './fixtures/shot.js';

const P = (x, y, z = 0) => ({ x, y, z });
const names = r => r.metrics.filter(m => m.ok === false).map(m => m.name).sort();
const get = (r, name) => r.metrics.find(m => m.name === name);

assert.equal(Math.round(angle(P(1, 0), P(0, 0), P(0, 1))), 90);
assert.ok(analyze([null, null, null]).error, 'no person -> error');

// smoother: exact on a parabola, bridges a gap, and refuses to extrapolate past the last seen sample
const par = Array.from({ length: 12 }, (_, i) => (i - 5) ** 2), ones = par.map(() => 1);
assert.ok(sg(par, ones).every((v, i) => Math.abs(v - par[i]) < 1e-9), 'quadratic fit reproduces a parabola');
assert.ok(Math.abs(sg(par, ones.map((v, i) => (i === 5 || i === 6 ? 0 : 1)))[5] - 0) < 1e-9, 'gap bridged');
assert.ok(isNaN(sg(par, ones.map((v, i) => (i > 8 ? 0 : 1)))[10]), 'no extrapolation past the data');

const good = analyze(shot(), 'right', dt);
assert.ok(Math.abs(good.dip * dt - 0.35) < 0.07, `dip at ${good.dip * dt}`);
assert.ok(Math.abs(good.set * dt - 0.5) < 0.07, `set at ${good.set * dt}`);
assert.ok(Math.abs(good.release * dt - 0.7) < 0.07, `release at ${good.release * dt}`);
for (const m of good.metrics) assert.equal(m.ok, true, `${m.name} should pass: ${m.shown} (conf ${m.conf})`);
// the synthetic knee has a sharp V (raw frames bottom out at 122°); smoothing may round it a couple of degrees
assert.ok(Math.abs(get(good, 'Knee bend at the dip').v - 120) < 5, get(good, 'Knee bend at the dip').shown);
assert.ok(Math.abs(get(good, 'Elbow at the set point').v - 85) < 3, get(good, 'Elbow at the set point').shown);
assert.deepEqual(good.warnings, []);

assert.deepEqual(names(analyze(shot({ guideBad: true, noDip: true }), 'right', dt)), ['Guide hand', 'Knee bend at the dip']);
// straight legs make the arms push: the set-point elbow is listed as a knock-on and the knees are the one fix to start with
const push = analyze(shot({ noDip: true, eSet: 112, yaw: 0 }), 'right', dt);
assert.deepEqual(names(push), ['Elbow at the set point', 'Knee bend at the dip']);
assert.deepEqual(push.focus.map(m => m.name), ['Knee bend at the dip']);
assert.deepEqual(push.focus[0].also, ['Elbow at the set point']);
assert.match(get(push, 'Elbow at the set point').tip, /^Likely a knock-on from your knee bend/);
const knee = get(push, 'Knee bend at the dip');
assert.equal(knee.gap, '35° outside the range');
assert.ok(knee.why && /Dip and freeze/.test(knee.drill), 'too-straight legs get the deeper-dip drill');
// the same pushed elbow with good legs is its own root cause
assert.deepEqual(analyze(shot({ eSet: 112, yaw: 0 }), 'right', dt).focus.map(m => m.name), ['Elbow at the set point']);
// a root that explains a knock-on outranks a single bigger miss (old fixed order put the guide hand first)
assert.deepEqual(analyze(shot({ noDip: true, eSet: 112, guideBad: true, yaw: 0 }), 'right', dt).focus.map(m => m.name),
  ['Knee bend at the dip', 'Guide hand']);

// side-on, forward/back angles sit in the image plane: an arm 8° short is a clear fix (and not also a dropped follow-through)
assert.deepEqual(names(analyze(shot({ eTop: 152, yaw: 0 }), 'right', dt)), ['Arm extension']);

// jitter plus every 7th frame missing: same phases, same grades
const noisy = analyze(shot({ noise: 0.02, drop: 7 }), 'right', dt);
assert.ok(Math.abs(noisy.release - good.release) <= 2 && Math.abs(noisy.set - good.set) <= 2 && Math.abs(noisy.dip - good.dip) <= 3,
  `noisy phases ${noisy.dip}/${noisy.set}/${noisy.release} vs ${good.dip}/${good.set}/${good.release}`);
for (const m of noisy.metrics) assert.equal(m.ok, true, `noisy: ${m.name} should still pass: ${m.shown} (conf ${m.conf})`);

// side-on: alignment can't be judged, so it's held back instead of guessed
const side = analyze(shot({ yaw: 0 }), 'right', dt);
assert.equal(get(side, 'Elbow alignment').ok, null);
assert.match(get(side, 'Elbow alignment').tip, /side-on/);
assert.deepEqual(names(side), []);

// a pushing guide hand that the camera can't see must not reach "Fix these first"
const hidden = analyze(shot({ guideBad: true, hide: [13, 15, 19] }), 'right', dt);
assert.equal(get(hidden, 'Guide hand').ok, null);
assert.ok(get(hidden, 'Guide hand').conf < 0.6);
assert.deepEqual(names(hidden), []);

// the same short arm at 45° is inside the wider depth margin: flagged Borderline, kept out of "Fix these first"
const short45 = analyze(shot({ eTop: 152 }), 'right', dt);
assert.deepEqual(names(short45), []);
assert.equal(get(short45, 'Arm extension').status, 'close');
assert.match(get(short45, 'Arm extension').tip, /side-on/);
assert.match(get(short45, 'Arm extension').gap, /^\d+° outside the range$/);

// camera angle is read back from the shoulder and hip lines
assert.ok(Math.abs(good.view - 45) <= 8 && Math.abs(side.view - 90) <= 8, `view ${good.view} / ${side.view}`);

// facing the camera: forward/back angles run into the lens and aren't graded, side-to-side alignment is at its best
const front = analyze(shot({ yaw: 90 }), 'right', dt);
for (const n of ['Knee bend at the dip', 'Elbow at the set point', 'Arm extension']) assert.equal(get(front, n).status, 'skip', n);
assert.equal(get(front, 'Elbow alignment').ok, true);

// left-handed shooter filmed 45° in front of the shooting (left) hand grades exactly like the right-handed one
const lefty = analyze(shot({ mirror: true, yaw: 135 }), 'left', dt);
assert.deepEqual(lefty.metrics.map(m => m.status), good.metrics.map(m => m.status));
assert.deepEqual(lefty.warnings, []);
assert.ok(Math.abs(get(lefty, 'Elbow at the set point').v - get(good, 'Elbow at the set point').v) < 1);
// ...and picking the wrong hand (or a mirrored video) says which hand to switch to
assert.match(analyze(shot({ mirror: true, yaw: 135 }), 'right', dt).error, /switch to Left hand/);

// right-hander filmed from the guide-hand side gets told to move the camera
assert.ok(analyze(shot({ yaw: 135 }), 'right', dt).warnings.some(w => /guide-hand side/.test(w)));

// shot history: mean, spread and hits per metric; a shot where a metric wasn't graded leaves a gap, not a zero
const hist = trends([{ v: { 'Knee bend at the dip': 120, 'Guide hand': 40 } }, { v: { 'Knee bend at the dip': 140 } }, { v: { 'Knee bend at the dip': 130 } }],
  good.metrics);
assert.deepEqual(hist.map(t => t.m.name), ['Knee bend at the dip', 'Guide hand']);
assert.deepEqual([hist[0].n, hist[0].mean, hist[0].sd, hist[0].hits], [3, 130, 10, 2]);
assert.deepEqual(hist[1].pts, [[0, 40]]);
assert.ok(isNaN(hist[1].sd) && hist[1].hits === 0);
assert.equal(get(good, 'Follow-through hold').fmt(0.4), '0.40 s');

console.log('ok: smoother, phases, grading, root-cause ranking, shot history, noise/dropouts, camera angle and occlusion all behave');
