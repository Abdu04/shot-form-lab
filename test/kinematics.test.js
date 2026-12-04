import { test } from 'node:test';
import assert from 'node:assert/strict';
import { angle, sg, track, series } from '../src/kinematics.js';
import { shot, DT } from './fixtures/shot.js';

const P = (x, y, z = 0) => ({ x, y, z });

test('angle at the middle point, in degrees', () => {
  assert.equal(Math.round(angle(P(1, 0), P(0, 0), P(0, 1))), 90);
});

test('smoother: exact on a parabola, bridges a gap, never extrapolates', () => {
  const par = Array.from({ length: 12 }, (_, i) => (i - 5) ** 2), ones = par.map(() => 1);
  assert.ok(sg(par, ones).every((v, i) => Math.abs(v - par[i]) < 1e-9), 'quadratic fit reproduces a parabola');
  assert.ok(Math.abs(sg(par, ones.map((v, i) => (i === 5 || i === 6 ? 0 : 1)))[5] - 0) < 1e-9, 'gap bridged');
  assert.ok(isNaN(sg(par, ones.map((v, i) => (i > 8 ? 0 : 1)))[10]), 'no extrapolation past the data');
});

test('track: a hidden joint has no position and zero confidence', () => {
  assert.ok(track(shot({ hide: [15] }))[15].every(p => p.c === 0 && Number.isNaN(p.x)), 'hidden joint: no position, zero confidence');
});

test('series: one value per frame, elbow bottoms out at the set point', () => {
  const s = series(track(shot({ yaw: 0 })), 'right', DT);
  assert.ok(Math.abs(Math.min(...s.elbow.filter(Number.isFinite)) - 85) < 3);
  assert.equal(s.elbow.length, 40);
});
