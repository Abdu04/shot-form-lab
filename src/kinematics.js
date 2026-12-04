// @ts-check
// Smoothing and per-frame signals: Frame[] (one MediaPipe pose per video frame) → Track (smoothed joints) → Series.
// Landmark ids: https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker
/** @typedef {import('./contracts.js').Frame} Frame @typedef {import('./contracts.js').Track} Track
 * @typedef {import('./contracts.js').Series} Series @typedef {import('./contracts.js').Hand} Hand */

export const SIDE = {
  right: { sh: 12, el: 14, wr: 16, idx: 20, hip: 24, kn: 26 },
  left: { sh: 11, el: 13, wr: 15, idx: 19, hip: 23, kn: 25 },
};
export const LEGS = [[23, 25, 27], [24, 26, 28]];
export const MIN_VIS = 0.5; // below this MediaPipe is usually guessing where a hidden joint is
export const SG_HALF_WINDOW = 3; // smoothing half-window: 7 frames, about 0.23 s at 30 fps

export const sub = (a, b) => [a.x - b.x, a.y - b.y, a.z - b.z];
export const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
export const deg = r => (r * 180) / Math.PI;
export const mean = v => (v = v.filter(x => !isNaN(x))).length ? v.reduce((a, b) => a + b) / v.length : NaN;
export const median = v => (v = v.filter(x => !isNaN(x)).sort((a, b) => a - b)).length ? v[v.length >> 1] : NaN;
export const mid = (a, b) => ({ x: mean([a.x, b.x]), y: mean([a.y, b.y]), z: mean([a.z, b.z]) }); // uses one side if the other is hidden
export const angle = (a, b, c) => {
  const u = sub(a, b), v = sub(c, b);
  return deg(Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (Math.hypot(...u) * Math.hypot(...v) || 1)))));
};

// Weighted Savitzky-Golay: local quadratic least-squares fit over ±SG_HALF_WINDOW frames, each sample weighted by how
// visible the joint was. Keeps peaks sharper than an average, bridges gaps of up to SG_HALF_WINDOW frames, never extrapolates.
export function sg(y, w) {
  return y.map((_, i) => {
    const S = [0, 0, 0, 0, 0], T = [0, 0, 0];
    let cnt = 0, lo = false, hi = false;
    for (let k = -SG_HALF_WINDOW; k <= SG_HALF_WINDOW; k++) {
      const wk = w[i + k];
      if (!(wk > 0)) continue;
      for (let m = 0, p = wk; m < 5; m++, p *= k) { S[m] += p; if (m < 3) T[m] += p * y[i + k]; }
      cnt++; lo ||= k <= 0; hi ||= k >= 0;
    }
    if (!lo || !hi) return NaN;
    const det = S[0] * (S[2] * S[4] - S[3] ** 2) - S[1] * (S[1] * S[4] - S[3] * S[2]) + S[2] * (S[1] * S[3] - S[2] ** 2);
    if (cnt < 3 || Math.abs(det) < 1e-9) return T[0] / S[0];
    return (T[0] * (S[2] * S[4] - S[3] ** 2) - S[1] * (T[1] * S[4] - S[3] * T[2]) + S[2] * (T[1] * S[3] - S[2] * T[2])) / det;
  });
}

// K[joint][frame] = smoothed world x,y,z + image ix,iy, and c = how well it was seen around that frame (0..1)
export function track(frames) {
  return Array.from({ length: 33 }, (_, j) => {
    const w = frames.map(f => {
      const p = f?.lm?.[j], v = p ? Math.min(p.visibility ?? 1, p.presence ?? 1) : 0;
      return v >= MIN_VIS ? v : 0;
    });
    const [x, y, z, ix, iy] = [['w', 'x'], ['w', 'y'], ['w', 'z'], ['lm', 'x'], ['lm', 'y']]
      .map(([src, key]) => sg(frames.map(f => f?.[src]?.[j]?.[key]), w));
    return w.map((_, i) => {
      const win = w.slice(Math.max(0, i - SG_HALF_WINDOW), i + SG_HALF_WINDOW + 1);
      return { x: x[i], y: y[i], z: z[i], ix: ix[i], iy: iy[i], c: win.reduce((a, b) => a + b) / win.length };
    });
  });
}

/** @param {number[]} s @param {number} from @param {number} to @param {(a: number, b: number) => boolean} better
 * @param {(i: number) => boolean} [ok] */
const pick = (s, from, to, better, ok = () => true) => {
  let best = -1;
  for (let i = Math.max(0, from); i <= Math.min(s.length - 1, to); i++)
    if (!isNaN(s[i]) && ok(i) && (best < 0 || better(s[i], s[best]))) best = i;
  return best;
};
export const argmin = (s, a, b, ok) => pick(s, a, b, (x, y) => x < y, ok);
export const argmax = (s, a, b, ok) => pick(s, a, b, (x, y) => x > y, ok);

/**
 * Per-frame signals that phase detection and the measurements read from, for the chosen shooting hand.
 * @param {Track} K @param {Hand} hand @param {number} dt seconds between frames
 * @returns {Series}
 */
export function series(K, hand, dt) {
  const S = SIDE[hand], G = SIDE[hand === 'right' ? 'left' : 'right'], n = K[0].length;
  /** @param {(i: number) => number} f */
  const ser = f => Array.from({ length: n }, (_, i) => f(i));
  /** @param {number} a @param {number} b @param {number} c */
  const ang = (a, b, c) => ser(i => angle(K[a][i], K[b][i], K[c][i]));
  const elbow = ang(S.sh, S.el, S.wr), arm = ang(S.hip, S.sh, S.el), wrist = ang(S.el, S.wr, S.idx), guide = ang(G.sh, G.el, G.wr);
  // each leg counts by how well it was seen, so a hidden far leg can't drag the knee angle
  const knee = ser(i => {
    let s = 0, ws = 0;
    for (const [a, b, c] of LEGS) {
      const v = angle(K[a][i], K[b][i], K[c][i]), w = Math.min(K[a][i].c, K[b][i].c, K[c][i].c);
      if (!isNaN(v) && w > 0) { s += w * v; ws += w; }
    }
    return ws ? s / ws : NaN;
  });
  // forearm lean sideways from vertical; positive = wrist inside the elbow, i.e. elbow flared out
  const flare = ser(i => {
    const a = sub(K[S.sh][i], K[G.sh][i]), f = sub(K[S.wr][i], K[S.el][i]);
    return deg(Math.atan2(-dot(f, a) / Math.hypot(...a), -f[1]));
  });
  const lean = ser(i => {
    const v = sub(mid(K[11][i], K[12][i]), mid(K[23][i], K[24][i]));
    return deg(Math.acos(-v[1] / Math.hypot(...v)));
  });
  // world heights, hips at 0, smaller = higher
  const wristY = K[S.wr].map(p => p.y), guideWristY = K[G.wr].map(p => p.y), shY = K[S.sh].map(p => p.y);
  // image coords for whole-body motion: world landmarks are hip-centred, so they rise with you
  const hipY = ser(i => mean([K[23][i].iy, K[24][i].iy])); // centre-of-mass proxy, larger = lower
  const footY = ser(i => mean([K[27][i].iy, K[28][i].iy]));
  const headY = K[0].map(p => p.iy);
  // hand speed relative to the hips, in 3D: near release the hand moves mostly forward, so upward speed alone peaks early
  const speed = ser(i => (i > 0 && i < n - 1 ? Math.hypot(...sub(K[S.wr][i + 1], K[S.wr][i - 1])) / (2 * dt) : NaN));
  return { elbow, arm, wrist, guide, knee, flare, lean, wristY, guideWristY, shY, hipY, footY, headY, speed };
}
