// Self-check: node analyze.test.mjs. Builds a synthetic side-on right-handed jump shot and checks the grading.
import assert from 'node:assert/strict';
import { analyze, angle } from './analyze.js';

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

function shot({ guideBad = false, noDip = false, eTop = 172 } = {}) {
  return Array.from({ length: 40 }, (_, i) => {
    const t = i * dt;
    const k = noDip ? 170 : lerp([[0, 170], [0.35, 120], [0.65, 175]], t);
    const e = lerp([[0, 140], [0.3, 140], [0.5, 85], [0.72, eTop]], t);
    const s = lerp([[0, 40], [0.5, 100], [0.72, 150], [1.05, 150], [1.2, 60]], t);
    const wf = lerp([[0, 180], [0.72, 180], [0.85, 120]], t);
    const g = guideBad ? lerp([[0, 90], [0.5, 90], [0.72, 165]], t) : 90;
    const w = Array.from({ length: 33 }, () => P(0, 0));
    w[0] = P(0, -0.75);
    const th = (180 - k) / 2, [a, b] = dir(th); // symmetric leg bend gives knee angle k
    for (const [h, kn, an, z] of [[23, 25, 27, 0.2], [24, 26, 28, -0.2]]) {
      w[h] = P(0, 0, z); w[kn] = P(0.45 * a, 0.45 * b, z); w[an] = P(0, 0.9 * b, z);
    }
    const limb = (sh, el, wr, idx, z, sA, eA, wA) => {
      w[sh] = P(0, -0.5, z);
      const [ux, uy] = dir(sA); w[el] = P(0.3 * ux, -0.5 + 0.3 * uy, z);
      const fA = sA + 180 - eA, [fx, fy] = dir(fA); w[wr] = P(w[el].x + 0.27 * fx, w[el].y + 0.27 * fy, z);
      const [hx, hy] = dir(fA - (180 - wA)); w[idx] = P(w[wr].x + 0.08 * hx, w[wr].y + 0.08 * hy, z);
    };
    limb(12, 14, 16, 20, -0.2, s, e, wf); // shooting arm (right)
    limb(11, 13, 15, 19, 0.2, 70, g, 180); // guide arm
    const lm = Array.from({ length: 33 }, () => P(0.5, 0.5));
    lm[0] = P(0.5, 0.1);
    lm[27] = lm[28] = P(0.5, lerp([[0, 0.9], [0.55, 0.9], [0.7, 0.82], [0.85, 0.9]], t));
    return { t, w, lm };
  });
}

assert.equal(Math.round(angle(P(1, 0), P(0, 0), P(0, 1))), 90);
assert.ok(analyze([null, null, null]).error, 'no person -> error');

const good = analyze(shot(), 'right', dt);
const byName = Object.fromEntries(good.metrics.map(m => [m.name, m]));
assert.ok(Math.abs(good.dip * dt - 0.35) < 0.07, `dip at ${good.dip * dt}`);
assert.ok(Math.abs(good.set * dt - 0.5) < 0.07, `set at ${good.set * dt}`);
assert.ok(Math.abs(good.release * dt - 0.7) < 0.07, `release at ${good.release * dt}`);
for (const m of good.metrics) assert.equal(m.ok, true, `${m.name} should pass: ${m.shown}`);
assert.ok(Math.abs(byName['Knee bend at the dip'].v - 120) < 3, byName['Knee bend at the dip'].shown);
assert.ok(Math.abs(byName['Elbow at the set point'].v - 85) < 2, byName['Elbow at the set point'].shown);

const bad = analyze(shot({ guideBad: true, noDip: true }), 'right', dt);
const failed = bad.metrics.filter(m => m.ok === false).map(m => m.name);
assert.deepEqual(failed.sort(), ['Guide hand', 'Knee bend at the dip']);

const short = analyze(shot({ eTop: 152 }), 'right', dt).metrics.filter(m => m.ok === false).map(m => m.name);
assert.deepEqual(short, ['Arm extension'], 'a short arm must not also count as a dropped follow-through');

console.log('ok: key frames and all 10 metrics graded as expected');
