import { test } from 'node:test';
import assert from 'node:assert/strict';
import { track, series } from '../src/kinematics.js';
import { findMoments, cameraView } from '../src/phases.js';
import { analyze } from '../src/analyze.js';
import { shot, DT } from './fixtures/shot.js';

const find = (opts, hand = 'right') => findMoments(series(track(shot(opts)), hand, DT), hand, DT);
const view = (opts, hand = 'right') => {
  const K = track(shot(opts)), { moments } = findMoments(series(K, hand, DT), hand, DT);
  return cameraView(K, hand, moments.dip, moments.release);
};

test('key moments land where the synthetic shot puts them', () => {
  const m = find({}).moments;
  assert.ok(Math.abs(m.dip * DT - 0.35) < 0.07, `dip at ${m.dip * DT}`);
  assert.ok(Math.abs(m.set * DT - 0.5) < 0.07, `set at ${m.set * DT}`);
  assert.ok(Math.abs(m.release * DT - 0.7) < 0.07, `release at ${m.release * DT}`);
});

test('jitter plus every 7th frame missing moves the moments by only a few frames', () => {
  const g = find({}).moments, n = find({ noise: 0.02, drop: 7 }).moments;
  assert.ok(Math.abs(n.release - g.release) <= 2 && Math.abs(n.set - g.set) <= 2 && Math.abs(n.dip - g.dip) <= 3,
    `noisy phases ${n.dip}/${n.set}/${n.release} vs ${g.dip}/${g.set}/${g.release}`);
});

test('picking the wrong hand (or a mirrored video) says which hand to switch to', () => {
  assert.match(find({ mirror: true, yaw: 135 }).error, /switch to Left hand/);
});

test('camera angle is read back from the shoulder and hip lines', () => {
  const diag = view({}), side = view({ yaw: 0 });
  assert.ok(Math.abs(diag.view - 45) <= 8 && Math.abs(side.view - 90) <= 8, `view ${diag.view} / ${side.view}`);
  assert.ok(diag.known && side.known);
});

test('a right-hander filmed from the guide-hand side is told to move the camera', () => {
  assert.ok(view({ yaw: 135 }).warnings.some(w => /guide-hand side/.test(w)));
});

test('an unreadable camera angle is reported instead of silently assumed', () => {
  const blind = analyze(shot({ hide: [11, 23] }), 'right', DT);
  assert.equal(blind.error, undefined);
  assert.ok(Number.isNaN(blind.view));
  assert.ok(blind.warnings.includes("Couldn't tell the camera angle from this clip, so the margins assume 45°. Keep both shoulders and hips in frame."));
});
