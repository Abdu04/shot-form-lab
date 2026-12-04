// analyze() is the boundary between the page (or any caller) and the maths: malformed input is a bug, so it throws.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { shot, DT } from './fixtures/shot.js';

test('malformed input throws a TypeError that names the problem', () => {
  assert.throws(() => analyze('x'), { name: 'TypeError', message: 'frames must be an array' });
  assert.throws(() => analyze(shot(), 'middle'), { message: "hand must be 'right' or 'left'" });
  assert.throws(() => analyze(shot(), 'right', 0), { message: 'dt must be a positive number' });
  assert.throws(() => analyze([null]), { message: 'frame 0 must be an object with a finite t' });
  assert.throws(() => analyze([{ t: 0, lm: [], w: [] }]), { message: 'frame 0: lm must have 33 landmarks' });
  assert.throws(() => analyze([{ t: 0, lm: shot()[0].lm }]), { message: 'frame 0: lm and w must come together' });
});

test('frames with no person found give a readable error, not a throw', () => {
  const empty = Array.from({ length: 40 }, (_, i) => ({ t: i * DT }));
  assert.equal(analyze(empty).error, "Couldn't find a person in enough frames. Keep your whole body in view and try again.");
});
