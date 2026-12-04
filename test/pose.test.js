import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFrames, seek } from '../src/pose.js';
import { shot } from './fixtures/shot.js';

// a video whose seeks fire on the next microtask, or never
const video = (duration, fires = true) => ({ duration, onseeked: null, set currentTime(t) { this._t = t; if (fires) queueMicrotask(() => this.onseeked?.()); }, get currentTime() { return this._t; } });
let calls = 0; const lm = shot()[0];
const marker = { detectForVideo: () => (calls++, { landmarks: [lm.lm], worldLandmarks: [lm.w] }) };

test('readFrames samples every STEP and keeps the landmarker clock rising', async () => {
  const a = await readFrames(video(0.2), marker, { clock: 1000 });
  assert.deepEqual([a.frames.length, a.missedSeeks, a.frames.every(f => f.lm && f.w)], [6, 0, true]);
  assert.ok(Math.abs(a.clock - 1200) < 1e-6);
});

test('a seek that never lands marks the frame missed and skips detection', async () => {
  calls = 0; const b = await readFrames(video(0.1, false), marker, { clock: 0, seekTimeoutMs: 5 });
  assert.deepEqual([b.missedSeeks, calls, b.frames.every(f => f.missed === 'seek' && !f.lm)], [3, 0, true]);
});

test('long clips are read up to MAX_SECONDS', async () => {
  assert.equal((await readFrames(video(20), marker, { clock: 0 })).frames.length, 450);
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
  assert.equal(await seek(video(1, false), 0.5, 5), false);
});
