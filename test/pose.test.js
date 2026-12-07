import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFrames, seek, openVideo, releaseVideo, clock, fitWithin, visibleGate, ClipError, TrackingError, isAbort, MAX_MISSED_IN_ROW } from '../src/pose.js';
import { shot } from './fixtures/shot.js';
import { FakeVideo, clip } from './fixtures/video.js';

// a video whose seeks land on the next microtask from the `from`th seek on (NEVER: none land)
const NEVER = Infinity;
const video = (duration, from = 1) => ({ duration, error: null, onseeked: null, seeks: 0,
  set currentTime(t) { this._t = t; if (++this.seeks >= from) queueMicrotask(() => this.onseeked?.()); }, get currentTime() { return this._t; } });
let calls = 0; const lm = shot()[0], stamps = [];
const marker = { detectForVideo: (img, ms) => (calls++, stamps.push(ms), { landmarks: [lm.lm], worldLandmarks: [lm.w] }) };
const ms = n => new Promise(ok => setTimeout(ok, n));

test('readFrames samples every STEP with rising landmarker timestamps', async () => {
  stamps.length = 0;
  const a = await readFrames(video(0.2), marker, { tick: clock(1000) });
  assert.deepEqual([a.frames.length, a.missedSeeks, a.frames.every(f => f.people?.length === 1 && f.people[0].lm && f.people[0].w)], [6, 0, true]);
  assert.ok(Math.abs(stamps.at(-1) - 1200) < 1e-6 && stamps.every((s, i) => !i || s > stamps[i - 1]));
});

test('a seek that never lands marks the frame missed and skips detection', async () => {
  calls = 0; const b = await readFrames(video(0.1, NEVER), marker, { tick: clock(), seekTimeoutMs: 5 });
  assert.deepEqual([b.missedSeeks, calls, b.frames.every(f => f.missed === 'seek' && !f.people)], [3, 0, true]);
});

test('everyone the landmarker finds is kept, in its order; a frame with nobody has an empty list', async () => {
  const two = shot()[5], many = { detectForVideo: (img, ms) => (ms > 1070 ? { landmarks: [], worldLandmarks: [] }
    : { landmarks: [lm.lm, two.lm], worldLandmarks: [lm.w, two.w] }) };
  const { frames } = await readFrames(video(0.1), many, { tick: clock(1000) });
  assert.deepEqual(frames.map(f => f.people.length), [2, 2, 0]);
  assert.equal(frames[0].people[1].lm, two.lm);
});

test('long clips are read up to MAX_SECONDS', async () => {
  assert.equal((await readFrames(video(20), marker, { tick: clock() })).frames.length, 450);
});

test('a superseded seek timing out leaves the newer seek alone', async () => {
  const v = { onseeked: null, currentTime: 0 };
  const a = seek(v, 1, 5), b = seek(v, 2, 200); // b replaces a before a's seek lands, as when scrubbing
  assert.equal(await a, false);
  v.onseeked?.(); // b lands after a's timer fired
  assert.equal(await b, true);
});

test('seek resolves true when the seek lands and false on timeout', async () => {
  assert.equal(await seek(video(1), 0.5, 50), true);
  assert.equal(await seek(video(1, NEVER), 0.5, 5), false);
});

// switching clips mid-read
test('an aborted read stops promptly, even mid-seek, and lets go of the video', async () => {
  const v = video(5, NEVER), ctrl = new AbortController(), t0 = Date.now();
  const read = readFrames(v, marker, { tick: clock(), signal: ctrl.signal, seekTimeoutMs: 10000 });
  setTimeout(() => ctrl.abort(), 20);
  await assert.rejects(read, e => isAbort(e));
  assert.ok(Date.now() - t0 < 1000, 'did not wait for the seek timeout');
  assert.equal(v.onseeked, null);
});

test('timestamps keep rising across an aborted read and the next one', async () => {
  stamps.length = 0;
  const tick = clock(), ctrl = new AbortController();
  await assert.rejects(readFrames(video(2), marker, { tick, signal: ctrl.signal, onFrame: i => i === 3 && ctrl.abort() }), e => isAbort(e));
  const cut = stamps.length;
  await readFrames(video(0.2), marker, { tick });
  assert.ok(stamps[cut] > stamps[cut - 1], `${stamps[cut]} after ${stamps[cut - 1]}`);
});

test('a video that stops decoding fails after a few missed seeks, not one timeout per frame', async () => {
  calls = 0; const v = video(10, NEVER);
  await assert.rejects(readFrames(v, marker, { tick: clock(), seekTimeoutMs: 5 }), e => e instanceof ClipError && /stopped loading partway/.test(e.message));
  assert.equal(v.seeks, MAX_MISSED_IN_ROW);
});

test('a decode error stops reading at once and says where', async () => {
  const v = video(10, NEVER); v.error = { code: 3 };
  await assert.rejects(readFrames(v, marker, { tick: clock(), seekTimeoutMs: 5 }), e => e instanceof ClipError && /stops decoding at 0\.00 s/.test(e.message));
  assert.equal(v.seeks, 1);
});

test('a seek that failed while the page was hidden is retried, not counted as missed', async () => {
  // ready() is asked before each seek and again after a failed one; the page went to the background during the first seek
  let asked = 0;
  const r = await readFrames(video(0.1, 2), marker, { tick: clock(), seekTimeoutMs: 5, ready: async () => ++asked === 2 });
  assert.deepEqual([r.missedSeeks, r.frames.length, r.frames.every(f => f.people?.length)], [0, 3, true]);
});

test('detection runs on what source() returns, e.g. a downscaled canvas', async () => {
  const seen = [], src = {};
  await readFrames(video(0.1), { detectForVideo: img => (seen.push(img), { landmarks: [], worldLandmarks: [] }) }, { tick: clock(), source: () => src });
  assert.ok(seen.length === 3 && seen.every(s => s === src));
});

test('a landmarker that throws is reported as a TrackingError, so the page can restart the engine', async () => {
  const boom = new Error('INTERNAL: Graph has errors');
  await assert.rejects(readFrames(video(1), { detectForVideo: () => { throw boom; } }, { tick: clock() }), e => e instanceof TrackingError && e.cause === boom);
});

test('visibleGate waits while the page is hidden and reports that it did', async () => {
  const doc = Object.assign(new EventTarget(), { hidden: false }), ready = visibleGate(doc), signal = new AbortController().signal;
  assert.equal(await ready(signal), false);
  doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange'));
  let done = false; const p = ready(signal).then(v => (done = true, v));
  await ms(5); assert.equal(done, false, 'still waiting while hidden');
  doc.hidden = false; doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(await p, true);
  assert.equal(await ready(signal), false, 'reported once');
  doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange')); doc.hidden = false; doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(await ready(signal), true, 'a hide that ended before the call still counts');
  const ctrl = new AbortController(); doc.hidden = true;
  const q = ready(ctrl.signal); ctrl.abort();
  assert.equal(await q, true, 'abort releases the wait');
});

test('fitWithin caps the long side and keeps the shape', () => {
  assert.deepEqual(fitWithin(3840, 2160, 1280), { width: 1280, height: 720 });
  assert.deepEqual(fitWithin(1080, 1920, 1280), { width: 720, height: 1280 });
  assert.deepEqual(fitWithin(640, 360, 1280), { width: 640, height: 360 });
  assert.deepEqual(fitWithin(5000, 1, 1280), { width: 1280, height: 1 });
});

// opening clips
test('openVideo opens, pauses and leaves no listeners behind', async () => {
  const v = new FakeVideo();
  await openVideo(v, clip());
  assert.ok(v.src.startsWith('blob:') && v.paused);
  assert.deepEqual(v.live, []);
});

test('a play() that never settles does not hang the open', async () => {
  const v = new FakeVideo({ play: 'hang' });
  await openVideo(v, clip(), { playGraceMs: 10 });
  assert.ok(v.paused);
});

test('an unsupported codec gets a format message and the clip is released', async () => {
  const v = new FakeVideo({ load: 'error', error: 4 });
  await assert.rejects(openVideo(v, clip()), e => e instanceof ClipError && /can't play its format/.test(e.message) && /Most Compatible/.test(e.message));
  assert.deepEqual([v.src, v.live], ['', []]);
});

test('a video whose picture can\'t be decoded (sound only) is a format error too', async () => {
  await assert.rejects(openVideo(new FakeVideo({ width: 0, height: 0 }), clip()), e => /can't play its format/.test(e.message));
});

test('a video that never loads times out with a readable error', async () => {
  const v = new FakeVideo({ load: 'never' });
  await assert.rejects(openVideo(v, clip(), { timeoutMs: 20 }), e => e instanceof ClipError && /a \.mov or \.mp4/.test(e.message));
  assert.deepEqual([v.src, v.live], ['', []]);
});

test('a file that is not a video is turned away before loading', async () => {
  const v = new FakeVideo();
  await assert.rejects(openVideo(v, clip('image/png')), e => e instanceof ClipError && /isn't a video/.test(e.message));
  assert.equal(v.src, '');
});

test('an unknown (Infinity) duration is found by seeking to the end', async () => {
  const v = new FakeVideo({ duration: Infinity, realDuration: 3.2 });
  await openVideo(v, clip());
  assert.deepEqual([v.duration, v.currentTime], [3.2, 0]);
});

test('a duration that never resolves is an error, not a silent empty read', async () => {
  await assert.rejects(openVideo(new FakeVideo({ duration: NaN }), clip()), e => e instanceof ClipError && /length couldn't be read/.test(e.message));
});

test('an aborted open rejects, releases the clip and leaves no listeners', async () => {
  const v = new FakeVideo({ load: 'never' }), ctrl = new AbortController();
  const p = openVideo(v, clip(), { signal: ctrl.signal });
  setTimeout(() => ctrl.abort(), 5);
  await assert.rejects(p, e => isAbort(e));
  assert.deepEqual([v.src, v.live], ['', []]);
});

test('opening a new clip revokes the old clip\'s URL', async () => {
  const revoked = [], real = URL.revokeObjectURL;
  URL.revokeObjectURL = u => (revoked.push(u), real(u));
  try {
    const v = new FakeVideo();
    await openVideo(v, clip()); const first = v.src;
    await openVideo(v, clip());
    assert.ok(revoked.includes(first) && v.src !== first);
    releaseVideo(v);
    assert.equal(v.src, '');
  } finally { URL.revokeObjectURL = real; }
});
