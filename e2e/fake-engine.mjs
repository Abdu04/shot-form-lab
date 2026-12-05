// Stand-in for the MediaPipe bundle in browser checks: replays a synthetic shot, so runs are fast and identical.
// Steered by window.__fake: { delay: busy ms per frame, none: no person found }.
import { shot } from '/test/fixtures/shot.js';

const cfg = /** @type {any} */ (globalThis).__fake ?? {};
const frames = shot({ yaw: 20 });
let k = 0;
export const PoseLandmarker = {
  async createFromOptions() {
    k = 0;
    return {
      detectForVideo() {
        if (cfg.delay) { const t = performance.now(); while (performance.now() - t < cfg.delay); }
        if (cfg.none) return { landmarks: [], worldLandmarks: [] };
        const f = frames[k++ % frames.length];
        return { landmarks: [f.lm], worldLandmarks: [f.w] };
      },
      close() {},
    };
  },
};
