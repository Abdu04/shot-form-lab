import { test } from 'node:test';
import assert from 'node:assert/strict';
import { track, series } from '../src/kinematics.js';
import { findMoments } from '../src/phases.js';
import { measure } from '../src/measure.js';
import { shot, DT } from './fixtures/shot.js';

const read = (opts, hand = 'right') => { const K = track(shot(opts)), s = series(K, hand, DT); return measure(K, s, findMoments(s, hand, DT).moments, hand); };

test('measure reads every rule, in rule order', () => {
  const m = read({});
  assert.deepEqual(Object.keys(m), ['knee', 'setElbow', 'alignment', 'extension', 'releaseHeight', 'wristSnap', 'hold', 'guideHand', 'timing', 'lean']);
  assert.ok(Math.abs(m.setElbow.v - 85) < 3 && Math.abs(m.knee.v - 120) < 5);
});

test('a hidden guide arm reads with low confidence', () => {
  assert.ok(read({ hide: [13, 15, 19] }).guideHand.conf < 0.6);
});
