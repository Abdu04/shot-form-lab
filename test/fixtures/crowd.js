// Several people in one clip, for the target-lock tests: the synthetic shooter from shot.js, moved and scaled in the
// picture, plus bystanders and defenders built the same way (world metres, hips at 0, y down; image 0..1).
import { shot, DT } from './shot.js';

const P = (x, y, z = 0) => ({ x, y, z });

/** One person's image landmarks moved to centre x `cx`, scaled by `k` about the feet, and pushed down by `dy`. */
export function place(person, { cx = 0.5, dy = 0, k = 1, vis } = {}) {
  const lm = person.lm.map(p => ({ ...p, x: cx + (p.x - 0.5) * k, y: 0.85 + (p.y - 0.85) * k + dy, visibility: vis ?? p.visibility }));
  return { lm, w: person.w };
}

/** A body facing the camera, in world metres from a few joint positions; everything else at the hips. */
function body({ arms = 'down' } = {}) {
  const b = Array.from({ length: 33 }, () => P(0, -0.6));
  b[0] = P(0, -0.75);
  // left side (11, 13, …) at +x, right side at -x
  for (const [s, h, kn, an, sx] of [[11, 23, 25, 27, 1], [12, 24, 26, 28, -1]]) {
    b[s] = P(sx * 0.18, -0.5); b[h] = P(sx * 0.12, 0); b[kn] = P(sx * 0.12, 0.45); b[an] = P(sx * 0.12, 0.9);
  }
  // arms: hanging, or straight up in a V with the hands apart (a contest), or straight out to the sides
  const arm = { down: [[0.2, -0.2], [0.21, 0.07]], up: [[0.26, -0.79], [0.33, -1.05]], out: [[0.48, -0.5], [0.75, -0.5]] }[arms];
  for (const [el, wr, idx, sx] of [[13, 15, 19, 1], [14, 16, 20, -1]]) {
    b[el] = P(sx * arm[0][0], arm[0][1]); b[wr] = P(sx * arm[1][0], arm[1][1]); b[idx] = P(sx * arm[1][0], arm[1][1] - 0.06);
  }
  return b;
}

/** World landmarks to image landmarks the way shot.js draws them: centred at x 0.5, feet at y 0.85. */
const image = (w, vis = 0.95) => w.map(p => ({ x: 0.5 + p.x * 0.35, y: 0.85 + (p.y - 0.9) * 0.35, z: 0, visibility: vis }));

/** A person standing still for `n` frames, arms down / up / out. */
export function stander(n, opts = {}) {
  const w = body(opts);
  return Array.from({ length: n }, () => ({ lm: image(w), w }));
}

/** The shot.js shooter's frames as people (one per frame), and the frame times. */
export function shooter(opts = {}) {
  const frames = shot(opts);
  return { times: frames.map(f => f.t), people: frames.map(f => (f.lm ? { lm: f.lm, w: f.w } : null)) };
}

/**
 * Raw frames (what readFrames returns) from per-person tracks: tracks[k][i] is person k in frame i, or null when the
 * detector missed them. `order` decides who MediaPipe lists first in frame i (it has no fixed order).
 * @param {number[]} times @param {(({lm: any[], w: any[]} | null)[])[]} tracks
 * @param {(i: number) => number[]} [order]
 */
export function crowd(times, tracks, order = () => tracks.map((_, k) => k)) {
  return times.map((t, i) => ({ t, people: order(i).map(k => tracks[k][i]).filter(p => p !== null && p !== undefined) }));
}

export { DT };
