// Self-check: node analyze.test.mjs. A synthetic right-handed jump shot, filmed from `yaw` degrees
// (0 = side-on, 45 = front-diagonal), with optional jitter, dropped frames and a hidden guide arm.
import assert from 'node:assert/strict';
import { analyze, angle, sg, trends } from './analyze.js';

const dt = 1 / 30;
const P = (x, y, z = 0) => ({ x, y, z });
const dir = a => [Math.sin((a * Math.PI) / 180), Math.cos((a * Math.PI) / 180)]; // 0 = down, 180 = up (y is down)
const lerp = (keys, t) => {
  for (let i = 1; i < keys.length; i++)
    if (t <= keys[i][0]) {
      const [t0, v0] = keys[i - 1], [t1, v1] = keys[i];
      return v0 + (v1 - v0) * Math.max(0, (t - t0) / (t1 - t0));
    }
  return keys.at(-1)[1];
};
const ramp = (t, t0, t1) => Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;

function shot({ guideBad = false, noDip = false, eSet = 85, eTop = 172, yaw = 45, noise = 0, drop = 0, hideGuide = false, mirror = false } = {}) {
  const cy = Math.cos((yaw * Math.PI) / 180), sy = Math.sin((yaw * Math.PI) / 180);
  return Array.from({ length: 40 }, (_, i) => {
    const t = i * dt;
    if (drop && i % drop === 3) return { t }; // detector missed this frame
    const k = noDip ? 170 : lerp([[0, 170], [0.35, 120], [0.65, 175]], t);
    // proximal-to-distal like a real shot: the shoulder lifts first, then the elbow whips open into the release at 0.72 s
    const u = ramp(t, 0.5, 0.65);
    const e = t < 0.55 ? lerp([[0, 140], [0.3, 140], [0.5, eSet]], t) : eSet + (eTop - eSet) * ramp(t, 0.55, 0.72) ** 2;
    const s = t < 0.5 ? lerp([[0, 40], [0.5, 100]], t) : t < 0.72 ? 100 + 50 * u * u * (3 - 2 * u) : lerp([[0.72, 150], [1.05, 150], [1.2, 60]], t);
    const wf = lerp([[0, 180], [0.72, 180], [0.85, 120]], t);
    const g = guideBad ? lerp([[0, 90], [0.5, 90], [0.72, 165]], t) : 90;
    const b = Array.from({ length: 33 }, () => P(0, -0.6));
    b[0] = P(0, -0.75);
    const th = (180 - k) / 2, [la, lb] = dir(th); // symmetric leg bend gives knee angle k
    for (const [h, kn, an, z] of [[23, 25, 27, 0.2], [24, 26, 28, -0.2]]) {
      b[h] = P(0, 0, z); b[kn] = P(0.45 * la, 0.45 * lb, z); b[an] = P(0, 0.9 * lb, z);
    }
    const limb = (sh, el, wr, idx, z, sA, eA, wA) => {
      b[sh] = P(0, -0.5, z);
      const [ux, uy] = dir(sA); b[el] = P(0.3 * ux, -0.5 + 0.3 * uy, z);
      const fA = sA + 180 - eA, [fx, fy] = dir(fA); b[wr] = P(b[el].x + 0.27 * fx, b[el].y + 0.27 * fy, z);
      const [hx, hy] = dir(fA - (180 - wA)); b[idx] = P(b[wr].x + 0.08 * hx, b[wr].y + 0.08 * hy, z);
    };
    limb(12, 14, 16, 20, -0.2, s, e, wf); // shooting arm (right)
    limb(11, 13, 15, 19, 0.2, 70, g, 180); // guide arm
    // a left-handed shooter is the mirror image: swap left/right labels and flip across the body's midline
    const swap = new Map([[11, 12], [13, 14], [15, 16], [19, 20], [23, 24], [25, 26], [27, 28]].flatMap(([a, c]) => [[a, c], [c, a]]));
    const body = mirror ? b.map((_, j) => { const q = b[swap.get(j) ?? j]; return P(q.x, q.y, -q.z); }) : b;
    // world landmarks are camera-aligned, so turning the camera rotates them about the vertical axis
    const w = body.map(p => P(p.x * cy + p.z * sy + noise * rnd(), p.y + noise * rnd(), -p.x * sy + p.z * cy + noise * rnd()));
    const jy = lerp([[0, 0], [0.55, 0], [0.7, -0.08], [0.85, 0]], t); // jump, in image units
    // image: feet stay on the floor, so the hips drop in the dip and everything rises in the jump
    const lm = w.map((p, j) => ({ x: 0.5 + p.x * 0.35, y: 0.85 + (p.y - b[27].y) * 0.35 + jy, z: 0,
      visibility: hideGuide && [13, 15, 19].includes(j) ? 0.2 : 0.95 }));
    return { t, w, lm };
  });
}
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
const hidden = analyze(shot({ guideBad: true, hideGuide: true }), 'right', dt);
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
