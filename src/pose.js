// @ts-check
// Video → frames: load the pose model, open a clip, and run the landmarker on every STEP of it.
// Timeouts are explicit and reported: a seek that never lands gives a { missed: 'seek' } frame, not a silently stale one.
// Everything that waits takes an AbortSignal, so switching clips stops the old one at once and frees what it held.
import { PoseLandmarker } from '../vendor/vision_bundle.mjs';

export const STEP = 1 / 30; // seconds between analysed frames
export const MAX_SECONDS = 15; // longer clips are read only this far
export const SEEK_TIMEOUT_MS = 2000; // some browsers never fire 'seeked' for a frame; don't wait forever
export const OPEN_TIMEOUT_MS = 10000;
export const PLAY_GRACE_MS = 1000; // iOS decodes only after play(); wait this long for it to start once the video has loaded
export const MAX_MISSED_IN_ROW = 5; // this many seeks in a row timing out means the decoder has stopped, not a slow frame
export const FRAME_MAX_SIDE = 1280; // frames are scaled to this for tracking and the overlay: 4K costs 9× the work, gains nothing
export const MODEL_BYTES_ESTIMATE = 9.4 * 1048576; // for the progress bar when the server sends no content-length
// everyone up to this many is tracked, so the shooter can be told apart from a defender or a bystander (target.js);
// each extra person costs another pass of the pose model on the frames they're in
export const MAX_PEOPLE = 3;

/** A problem with the clip itself. The page heads it "Couldn't read this video"; the message says why and what to do.
 * Anything else thrown here is a bug. */
export class ClipError extends Error {
  /** @param {string} message */
  constructor(message) { super(message); this.name = 'ClipError'; }
}
/** The landmarker itself failed. MediaPipe's graph stays broken after an error, so the engine must be rebuilt. */
export class TrackingError extends Error {
  /** @param {unknown} cause */
  constructor(cause) { super(`pose tracking failed: ${cause instanceof Error ? cause.message : cause}`, { cause }); this.name = 'TrackingError'; }
}
const FORMAT = "This browser can't play its format (often HEVC from phones). Open this page on the phone that filmed it, or set the camera to Most Compatible (iPhone: Settings › Camera › Formats).";
const OPEN = 'Try a .mov or .mp4 straight from your camera.';

/** @param {unknown} e */
export const isAbort = e => e instanceof Error && e.name === 'AbortError';
/** @param {AbortSignal | undefined} signal */
const stop = signal => { if (signal?.aborted) throw new DOMException('Superseded by a newer clip', 'AbortError'); };

/**
 * Landmarker timestamps for VIDEO mode, which must rise for the landmarker's whole life. Share one across clips: a
 * read that throws or is aborted part-way still used up its timestamps.
 * @param {number} [start] ms
 * @returns {() => number}
 */
export function clock(start = 0) {
  let ms = start;
  return () => (ms += STEP * 1000);
}

/** How many frames readFrames analyses in a clip this long. @param {number} duration seconds */
export const frameCount = duration => Math.floor(Math.min(duration, MAX_SECONDS) / STEP - 1e-9) + 1; // t = i·STEP avoids float drift

/** @param {number} w @param {number} h @param {number} max longest side @returns {{ width: number, height: number }} */
export function fitWithin(w, h, max) {
  const k = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** @typedef {import('./contracts.js').RawFrame} RawFrame */
/** What seeking needs of a video element (tests pass plain objects). @typedef {{ currentTime: number, onseeked: ((ev: any) => any) | null }} Seekable */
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
  const make = delegate => PoseLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetBuffer: buf, delegate }, runningMode: 'VIDEO', numPoses: MAX_PEOPLE });
  try { return { landmarker: await make('GPU'), delegate: 'GPU' }; } catch { return { landmarker: await make('CPU'), delegate: 'CPU' }; }
}

/**
 * Stops the clip and frees its decoder and blob URL. Safe to call on an empty element.
 * @param {Pick<HTMLVideoElement, 'pause' | 'src' | 'removeAttribute' | 'load'>} video
 */
export function releaseVideo(video) {
  video.pause();
  if (video.src.startsWith('blob:')) URL.revokeObjectURL(video.src);
  video.removeAttribute('src'); // src = '' would make some browsers try to load the page itself as a video
  video.load();
}

/**
 * Loads a file into the video element, ready for seeking. On any failure the clip is released again.
 * @param {HTMLVideoElement} video
 * @param {File} file
 * @param {{ signal?: AbortSignal, timeoutMs?: number, playGraceMs?: number }} [opts]
 * @returns {Promise<void>} rejects with a ClipError the user can act on, or an AbortError
 */
export async function openVideo(video, file, { signal, timeoutMs = OPEN_TIMEOUT_MS, playGraceMs = PLAY_GRACE_MS } = {}) {
  if (file.type && !file.type.startsWith('video/')) throw new ClipError("That file isn't a video. Choose a .mov or .mp4 from your camera.");
  releaseVideo(video);
  video.src = URL.createObjectURL(file);
  try {
    const played = Promise.resolve(video.play()).catch(() => {}); // iOS only decodes frames after play()
    await loaded(video, timeoutMs, signal);
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let grace;
    await Promise.race([played, new Promise(ok => { grace = setTimeout(ok, playGraceMs); })]);
    clearTimeout(grace);
    video.pause();
    stop(signal);
    // some browsers play an HEVC file's sound but give it no picture
    if (!(video.videoWidth > 0 && video.videoHeight > 0)) throw new ClipError(FORMAT);
    // MediaRecorder files can report Infinity until the end has been sought
    if (video.duration === Infinity && (await seek(video, 1e9, timeoutMs, signal))) await seek(video, 0, timeoutMs, signal);
    stop(signal);
    if (!(video.duration > 0 && Number.isFinite(video.duration)))
      throw new ClipError("Its length couldn't be read. Save it again from your camera or gallery app, then try again.");
  } catch (e) {
    releaseVideo(video);
    if (isAbort(e) || e instanceof ClipError) throw e;
    throw new ClipError(OPEN);
  }
}

/**
 * Resolves once the first frame is decoded; rejects with a ClipError on a load error or the timeout, or an AbortError.
 * Removes every listener it added, whichever way it ends.
 * @param {HTMLVideoElement} video @param {number} timeoutMs @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
function loaded(video, timeoutMs, signal) {
  return new Promise((ok, fail) => {
    const finish = (/** @type {Error | null} */ err) => {
      clearTimeout(timer);
      video.removeEventListener('loadeddata', pass);
      video.removeEventListener('error', broke);
      signal?.removeEventListener('abort', abort);
      err ? fail(err) : ok();
    };
    // code 3 (decode) and 4 (not supported) are the codec saying no; 1 and 2 are aborted or unreadable loads
    const pass = () => finish(null), broke = () => finish(new ClipError(video.error && video.error.code >= 3 ? FORMAT : OPEN));
    const abort = () => finish(new DOMException('Superseded by a newer clip', 'AbortError'));
    const timer = setTimeout(() => finish(new ClipError(OPEN)), timeoutMs);
    video.addEventListener('loadeddata', pass);
    video.addEventListener('error', broke);
    signal?.addEventListener('abort', abort);
    if (signal?.aborted) abort();
    else if (video.error) broke();
    else if (video.readyState >= 2) pass();
  });
}

/**
 * @param {Seekable} video
 * @param {number} t seconds
 * @param {number} [timeoutMs]
 * @param {AbortSignal} [signal] aborting resolves false at once
 * @returns {Promise<boolean>} false if the seek didn't land within timeoutMs
 */
export function seek(video, t, timeoutMs = SEEK_TIMEOUT_MS, signal) {
  return new Promise(done => {
    if (signal?.aborted) return done(false);
    // a newer seek may have replaced our handler (scrubbing): only clear it if it's still ours
    const end = (/** @type {boolean} */ landed) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', quit);
      if (video.onseeked === land) video.onseeked = null;
      done(landed);
    };
    const land = () => end(true), quit = () => end(false);
    const timer = setTimeout(quit, timeoutMs);
    signal?.addEventListener('abort', quit);
    video.onseeked = land;
    video.currentTime = t;
  });
}

/**
 * Pauses reading while the page is hidden: background tabs throttle timers and may stop decoding, so seeks there
 * would time out and be counted as missed. One listener for the page's life, however many clips are read.
 * @param {Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>} doc
 * @returns {(signal: AbortSignal) => Promise<boolean>} resolves once the page is visible (or on abort); true if the
 *   page was hidden at any point since the last call, so a seek that failed meanwhile can be retried
 */
export function visibleGate(doc) {
  let wasHidden = false;
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) wasHidden = true; });
  return signal => new Promise(ok => {
    const check = () => {
      if (doc.hidden && !signal.aborted) return;
      doc.removeEventListener('visibilitychange', check);
      signal.removeEventListener('abort', check);
      const was = wasHidden || doc.hidden;
      wasHidden = false;
      ok(was);
    };
    doc.addEventListener('visibilitychange', check);
    signal.addEventListener('abort', check);
    check();
  });
}

/**
 * Draws the current video frame into one reused canvas, scaled to FRAME_MAX_SIDE. Detecting on this canvas rather
 * than the video also means the landmarker sees phone videos the right way up: 2D drawImage applies a video's rotation
 * metadata (iPhone portrait clips are stored landscape) the same way the page shows it.
 * @param {HTMLCanvasElement} canvas
 * @returns {(video: HTMLVideoElement) => HTMLCanvasElement | HTMLVideoElement} the video itself if no 2D context
 *   could be had (out of canvas memory), so tracking still runs
 */
export function frameGrabber(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return video => video;
  return video => {
    const { width, height } = fitWithin(video.videoWidth, video.videoHeight, FRAME_MAX_SIDE);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    ctx.drawImage(video, 0, 0, width, height);
    return canvas;
  };
}

/**
 * @template V
 * @param {V & Seekable & { duration: number, error: { code: number } | null }} video
 * @param {{ detectForVideo(img: any, ms: number): { landmarks: Landmark[][], worldLandmarks: Landmark[][] } }} landmarker
 * @param {{ tick: () => number, signal?: AbortSignal, onFrame?: (i: number, f: RawFrame) => void, seekTimeoutMs?: number,
 *   ready?: (signal: AbortSignal) => Promise<boolean>, source?: (video: V) => unknown }} opts tick: the landmarker's
 *   timestamps (see clock); ready: see visibleGate; source: what to detect on (default the video)
 * @returns {Promise<{ frames: RawFrame[], missedSeeks: number }>} everyone found in each frame, in the landmarker's
 *   order; rejects with a ClipError when the video stops decoding,
 *   a TrackingError when the landmarker throws, or an AbortError
 */
export async function readFrames(video, landmarker, { tick, signal, onFrame, seekTimeoutMs = SEEK_TIMEOUT_MS, ready, source = v => v }) {
  const n = frameCount(video.duration);
  const live = signal ?? new AbortController().signal;
  /** @type {RawFrame[]} */
  const frames = [];
  let missedSeeks = 0, inRow = 0;
  for (let i = 0; i < n; ) {
    const t = i * STEP;
    await ready?.(live);
    stop(signal);
    const landed = await seek(video, t, seekTimeoutMs, signal);
    stop(signal);
    /** @type {RawFrame} */
    let f = { t, missed: 'seek' };
    if (landed) {
      inRow = 0;
      let p;
      try { p = landmarker.detectForVideo(source(video), tick()); } catch (e) { throw new TrackingError(e); }
      f = { t, people: p.landmarks.map((lm, k) => ({ lm, w: p.worldLandmarks[k] })).filter(q => q.w) };
    } else {
      if (video.error) throw new ClipError(`It stops decoding at ${t.toFixed(2)} s and may be damaged. Save it again from your camera app, or open this page on the phone that filmed it.`);
      if (await ready?.(live)) continue; // the page was hidden: try this frame again
      stop(signal);
      if (++inRow >= MAX_MISSED_IN_ROW) throw new ClipError('Frames stopped loading partway through. Try again; if it repeats, trim the clip to the one shot.');
      missedSeeks++;
    }
    frames.push(f);
    onFrame?.(i, f);
    i++;
  }
  return { frames, missedSeeks };
}
