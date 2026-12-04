// @ts-check
// Video → frames: load the pose model, open a clip, and run the landmarker on every STEP of it.
// Timeouts are explicit and reported: a seek that never lands gives a { missed: 'seek' } frame, not a silently stale one.
import { PoseLandmarker } from '../vendor/vision_bundle.mjs';

export const STEP = 1 / 30; // seconds between analysed frames
export const MAX_SECONDS = 15; // longer clips are read only this far
export const SEEK_TIMEOUT_MS = 2000; // some browsers never fire 'seeked' for a frame; don't wait forever
export const OPEN_TIMEOUT_MS = 10000;
export const MODEL_BYTES_ESTIMATE = 9.4 * 1048576; // for the progress bar when the server sends no content-length

/** @typedef {import('./contracts.js').Frame} Frame */
/** @typedef {import('./contracts.js').Landmark} Landmark */

/**
 * @param {(got: number, total: number) => void} onProgress called per downloaded chunk, then once with got === total
 *   when the download is done and the engine is starting
 * @returns {Promise<{ landmarker: PoseLandmarker, delegate: 'GPU' | 'CPU' }>}
 */
export async function loadLandmarker(onProgress) {
  const r = await fetch(new URL('../vendor/pose_landmarker_full.task', import.meta.url));
  if (!r.ok || !r.body) throw new Error(`model download failed (${r.status})`);
  const total = Number(r.headers.get('content-length')) || MODEL_BYTES_ESTIMATE, parts = [], rd = r.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    parts.push(value); got += value.length;
    onProgress(got, total);
  }
  onProgress(got, got);
  const buf = new Uint8Array(await new Blob(parts).arrayBuffer());
  const fileset = { wasmLoaderPath: new URL('../vendor/vision_wasm_internal.js', import.meta.url).href,
    wasmBinaryPath: new URL('../vendor/vision_wasm_internal.wasm', import.meta.url).href };
  /** @param {'GPU' | 'CPU'} delegate */
  const make = delegate => PoseLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetBuffer: buf, delegate }, runningMode: 'VIDEO', numPoses: 1 });
  try { return { landmarker: await make('GPU'), delegate: 'GPU' }; } catch { return { landmarker: await make('CPU'), delegate: 'CPU' }; }
}

/** @param {HTMLVideoElement} video @param {File} file @returns {Promise<void>} */
export async function openVideo(video, file) {
  URL.revokeObjectURL(video.src);
  video.src = URL.createObjectURL(file);
  await video.play().catch(() => {}); // iOS only decodes frames after play()
  video.pause();
  await new Promise((ok, bad) => {
    const done = (/** @type {boolean} */ good) => { clearTimeout(timer); good ? ok(undefined) : bad(new Error("Couldn't open that video. Try a .mov or .mp4 from your camera.")); };
    const timer = setTimeout(() => done(false), OPEN_TIMEOUT_MS);
    if (video.error) return done(false);
    if (video.readyState >= 2) return done(true);
    video.addEventListener('loadeddata', () => done(true), { once: true });
    video.addEventListener('error', () => done(false), { once: true });
  });
}

/**
 * @param {{ currentTime: number, onseeked: (() => void) | null }} video
 * @param {number} t seconds
 * @returns {Promise<boolean>} false if the seek didn't land within timeoutMs
 */
export function seek(video, t, timeoutMs = SEEK_TIMEOUT_MS) {
  return new Promise(done => {
    const landed = () => { clearTimeout(timer); video.onseeked = null; done(true); };
    // a newer seek may have replaced our handler (scrubbing): only clear it if it's still ours
    const timer = setTimeout(() => { if (video.onseeked === landed) video.onseeked = null; done(false); }, timeoutMs);
    video.onseeked = landed;
    video.currentTime = t;
  });
}

/**
 * @param {{ duration: number, currentTime: number, onseeked: (() => void) | null }} video
 * @param {{ detectForVideo(v: any, ms: number): { landmarks: Landmark[][], worldLandmarks: Landmark[][] } }} landmarker
 * @param {{ clock: number, onFrame?: (i: number, f: Frame) => void, seekTimeoutMs?: number }} opts clock = the last
 *   timestamp (ms) given to the landmarker, which must keep rising across videos
 * @returns {Promise<{ frames: Frame[], missedSeeks: number, clock: number }>}
 */
export async function readFrames(video, landmarker, { clock, onFrame, seekTimeoutMs = SEEK_TIMEOUT_MS }) {
  const n = Math.floor(Math.min(video.duration, MAX_SECONDS) / STEP - 1e-9) + 1; // t = i·STEP avoids float drift
  /** @type {Frame[]} */
  const frames = [];
  let missedSeeks = 0;
  for (let i = 0; i < n; i++) {
    const t = i * STEP;
    /** @type {Frame} */
    let f = { t, missed: 'seek' };
    if (await seek(video, t, seekTimeoutMs)) {
      const p = landmarker.detectForVideo(video, (clock += STEP * 1000));
      f = p.landmarks[0] ? { t, lm: p.landmarks[0], w: p.worldLandmarks[0] } : { t };
    } else missedSeeks++;
    frames.push(f);
    onFrame?.(i, f);
  }
  return { frames, missedSeeks, clock };
}
