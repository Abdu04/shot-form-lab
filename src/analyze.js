// @ts-check
// The analysis pipeline: validate the frames, smooth them (kinematics.js), find the shot's moments (phases.js),
// read each measurement (measure.js) and grade it (scoring.js).
import { track, series } from './kinematics.js';
import { findMoments, cameraView, ASSUMED_VIEW } from './phases.js';
import { measure } from './measure.js';
import { grade, rank } from './scoring.js';

// Callers hand us untrusted shapes (the page, tests, future tools): reject malformed input loudly instead of
// letting a missing field turn into NaN grades further down.
/** @param {unknown} frames @param {unknown} hand @param {unknown} dt */
function validate(frames, hand, dt) {
  if (!Array.isArray(frames)) throw new TypeError('frames must be an array');
  if (hand !== 'right' && hand !== 'left') throw new TypeError("hand must be 'right' or 'left'");
  if (typeof dt !== 'number' || !(dt > 0) || !Number.isFinite(dt)) throw new TypeError('dt must be a positive number');
  frames.forEach((f, i) => {
    if (!f || typeof f !== 'object' || !Number.isFinite(f.t)) throw new TypeError(`frame ${i} must be an object with a finite t`);
    for (const key of ['lm', 'w'])
      if (f[key] !== undefined && !(Array.isArray(f[key]) && f[key].length === 33)) throw new TypeError(`frame ${i}: ${key} must have 33 landmarks`);
    if (!f.lm !== !f.w) throw new TypeError(`frame ${i}: lm and w must come together`);
  });
}

/**
 * @param {import('./contracts.js').Frame[]} frames one entry per video frame, oldest first
 * @param {import('./contracts.js').Hand} [hand]
 * @param {number} [dt] seconds between frames
 * @returns {import('./contracts.js').Result}
 */
export function analyze(frames, hand = 'right', dt = 1 / 30) {
  validate(frames, hand, dt);
  if (frames.filter(f => f?.w).length < 10)
    return { error: "Couldn't find a person in enough frames. Keep your whole body in view and try again." };

  const K = track(frames), s = series(K, hand, dt);
  const found = findMoments(s, hand, dt);
  if ('error' in found) return { error: found.error };
  const moments = found.moments, cam = cameraView(K, hand, moments.dip, moments.release);
  const metrics = grade(measure(K, s, moments, hand), cam.known ? cam.view : ASSUMED_VIEW, hand);
  return { moments, elbow: s.elbow, knee: s.knee, metrics, focus: rank(metrics), warnings: [...found.warnings, ...cam.warnings], view: Math.round(cam.view) };
}

// Shot history. shots = [{ at, v: { [metric name]: graded value } }], oldest first; metrics = this shot's, for ranges and order.
// Returns per metric the graded readings as [shot index, value], their mean, spread (sample SD) and how many hit the range.
export function trends(shots, metrics) {
  return metrics.map(m => {
    const pts = shots.map((s, i) => [i, s.v[m.name]]).filter(([, v]) => Number.isFinite(v)), n = pts.length;
    const mean = pts.reduce((a, [, v]) => a + v, 0) / n;
    const sd = n > 1 ? Math.sqrt(pts.reduce((a, [, v]) => a + (v - mean) ** 2, 0) / (n - 1)) : NaN;
    return { m, pts, n, mean, sd, hits: pts.filter(([, v]) => v >= m.lo && v <= m.hi).length };
  }).filter(t => t.n);
}
