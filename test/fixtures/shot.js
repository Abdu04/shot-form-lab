// Synthetic right-handed jump shot for tests and browser checks: 40 frames at 30 fps, filmed from `yaw` degrees
// (0 = side-on, 45 = front-diagonal, 90 = facing the camera), with optional jitter, dropped frames and hidden joints.
export const DT = 1 / 30;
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
let seed;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;

// hide: landmark ids drawn at visibility 0.2, i.e. ones MediaPipe would flag as hidden
export function shot({ guideBad = false, noDip = false, eSet = 85, eTop = 172, yaw = 45, noise = 0, drop = 0, hide = [], mirror = false } = {}) {
  seed = 7; // each case gets the same jitter, whatever ran before it
  const cy = Math.cos((yaw * Math.PI) / 180), sy = Math.sin((yaw * Math.PI) / 180);
  return Array.from({ length: 40 }, (_, i) => {
    const t = i * DT;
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
      visibility: hide.includes(j) ? 0.2 : 0.95 }));
    return { t, w, lm };
  });
}
