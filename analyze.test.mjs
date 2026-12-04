// Self-check: node analyze.test.mjs. A synthetic right-handed jump shot, filmed from `yaw` degrees
// (0 = side-on, 45 = front-diagonal), with optional jitter, dropped frames and a hidden guide arm.
import assert from 'node:assert/strict';
import { analyze, angle, sg } from './analyze.js';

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

function shot({ guideBad = false, noDip = false, eTop = 172, yaw = 45, noise = 0, drop = 0, hideGuide = false } = {}) {
  const cy = Math.cos((yaw * Math.PI) / 180), sy = Math.sin((yaw * Math.PI) / 180);
  return Array.from({ length: 40 }, (_, i) => {
    const t = i * dt;
    if (drop && i % drop === 3) return { t }; // detector missed this frame
    const k = noDip ? 170 : lerp([[0, 170], [0.35, 120], [0.65, 175]], t);
    // proximal-to-distal like a real shot: the shoulder lifts first, then the elbow whips open into the release at 0.72 s
    const u = ramp(t, 0.5, 0.65);
    const e = t < 0.55 ? lerp([[0, 140], [0.3, 140], [0.5, 85]], t) : 85 + (eTop - 85) * ramp(t, 0.55, 0.72) ** 2;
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
    // world landmarks are camera-aligned, so turning the camera rotates them about the vertical axis
    const w = b.map(p => P(p.x * cy + p.z * sy + noise * rnd(), p.y + noise * rnd(), -p.x * sy + p.z * cy + noise * rnd()));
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
assert.deepEqual(names(analyze(shot({ eTop: 152 }), 'right', dt)), ['Arm extension'], 'a short arm is not also a dropped follow-through');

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

console.log('ok: smoother, phases, grading, noise/dropouts, side-on and occlusion all behave');
