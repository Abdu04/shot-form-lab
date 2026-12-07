// Stand-in for the MediaPipe bundle in browser checks: replays a synthetic shot, so runs are fast and identical.
// Steered by window.__fake: { delay: busy ms per frame, none: no person found, crowd: more people in the frame }.
// crowd 'bystander': the shooter on the left and someone standing still on the right; 'two': a second, smaller shooter
// on the right; 'still': two people standing still, nobody shooting. The landmarker lists people in no fixed order.
import { shot } from '/test/fixtures/shot.js';
import { place, stander } from '/test/fixtures/crowd.js';

const cfg = /** @type {any} */ (globalThis).__fake ?? {};
const frames = shot({ yaw: 20 }), n = frames.length;
const solo = frames.map(f => ({ lm: f.lm, w: f.w }));
const others = {
  bystander: () => [solo.map(p => place(p, { cx: 0.3, k: 0.7 })), stander(n).map(p => place(p, { cx: 0.75, k: 0.7 }))],
  two: () => [solo.map(p => place(p, { cx: 0.3, k: 0.75 })), solo.map(p => place(p, { cx: 0.75, k: 0.6 }))],
  still: () => [stander(n).map(p => place(p, { cx: 0.3, k: 0.6 })), stander(n, { arms: 'out' }).map(p => place(p, { cx: 0.72, k: 0.7 }))],
};
const people = cfg.crowd ? others[cfg.crowd]() : [solo];
let k = 0;
export const PoseLandmarker = {
  async createFromOptions() {
    k = 0;
    return {
      detectForVideo() {
        if (cfg.delay) { const t = performance.now(); while (performance.now() - t < cfg.delay); }
        if (cfg.none) return { landmarks: [], worldLandmarks: [] };
        const i = k++ % n, seen = people.map(p => p[i]);
        if (i % 2) seen.reverse();
        return { landmarks: seen.map(p => p.lm), worldLandmarks: seen.map(p => p.w) };
      },
      close() {},
    };
  },
};
