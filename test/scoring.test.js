import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grade, rank, summary } from '../src/scoring.js';
import { ms, by } from './fixtures/readings.js';

test('summary counts graded, on-target and not-graded readings', () => {
  assert.deepEqual(summary(grade(ms(), 90, 'right')), { graded: 9, onTarget: 9, borderline: 0, notGraded: 1, total: 10 }); // alignment can't be seen side-on
  assert.equal(by(grade(ms(), 90, 'right'), 'alignment').status, 'skip');
  assert.deepEqual(summary(grade(ms(), 45, 'right')), { graded: 10, onTarget: 10, borderline: 0, notGraded: 0, total: 10 });
});

test('a reading inside the margin is borderline, past it is a fix weighted by distance', () => {
  const close = by(grade(ms({ knee: 138 }), 90, 'right'), 'knee');
  assert.deepEqual([close.status, close.gap, close.margin], ['close', '3° outside the range', '±4°']);
  const fix = by(grade(ms({ knee: 140 }), 90, 'right'), 'knee');
  assert.deepEqual([fix.status, fix.side], ['fix', 'high']);
  assert.ok(Math.abs(fix.weight - 2.5) < 1e-9); // cos(90°) isn't exactly 0, so the margin is 4 + ~1e-15
  assert.equal(by(grade(ms({ knee: 170 }), 90, 'right'), 'knee').weight, 6); // capped at 3 margins
});

test('missing, hidden and cut readings are not graded', () => {
  assert.equal(by(grade(ms({ knee: NaN }), 90, 'right'), 'knee').shown, '—');
  const g = grade({ ...ms(), guideHand: { v: 0, frame: 0, conf: 0.3 }, hold: { v: 0.1, frame: 0, conf: 0, nograde: 'X' } }, 90, 'right');
  assert.deepEqual([by(g, 'guideHand').status, by(g, 'hold').tip], ['skip', 'X']);
});

test('rank puts root causes first and folds knock-ons under them', () => {
  const push = grade(ms({ knee: 170, setElbow: 112 }), 90, 'right'), focus = rank(push);
  assert.deepEqual(focus.map(m => m.id), ['knee']);
  assert.deepEqual([focus[0].also, by(push, 'setElbow').cause], [['setElbow'], 'knee']);
  assert.match(by(push, 'setElbow').tip, /^Likely a knock-on from your knee bend at the dip: fix that first\. /);
  assert.deepEqual(rank(grade(ms({ knee: 170, setElbow: 112, guideHand: 65 }), 90, 'right')).map(m => m.id), ['knee', 'guideHand']);
});
