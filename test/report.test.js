import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRows, renderFocus, sparkline, reportNotes, historyNote, missedNote } from '../src/report.js';
import { grade, rank, summary } from '../src/scoring.js';
import { trends } from '../src/history.js';
import { analyze } from '../src/analyze.js';
import { ms } from './fixtures/readings.js';
import { shot, DT } from './fixtures/shot.js';

test('rows show every status with its chip and gap', () => {
  const rows = renderRows(grade(ms({ knee: 138, extension: NaN, guideHand: 65 }), 90, 'right'));
  for (const s of ['Borderline', 'Not graded', 'Not measured', 'Work on this', '35° outside the range']) assert.ok(rows.includes(s), s);
});

test('focus gives the top two a why and a drill, and names the knock-ons', () => {
  const m3 = grade(ms({ knee: 170, setElbow: 112, guideHand: 65, lean: 40 }), 90, 'right'), f = renderFocus(rank(m3), m3);
  assert.equal(f.split('Why it matters:').length - 1, 2); assert.equal(f.split('Drill:').length - 1, 2);
  assert.ok(f.includes('Fixing this should also help your elbow at the set point.'));
  assert.ok(renderFocus([], []).includes('Nothing major stands out.'));
});

test('sparkline labels every reading and colours the latest by the range', () => {
  const knee = grade(ms(), 45, 'right')[0], t = trends([{ at: 1, v: { knee: 120 } }, { at: 2, v: { knee: 140 } }, { at: 3, v: { knee: 130 } }], [knee])[0];
  assert.ok(sparkline(t, 3).includes('aria-label="Knee bend at the dip, oldest to newest: 120°, 140°, 130°"'));
  assert.ok(sparkline(t, 3).trimEnd().endsWith('fill="#1f4fd1"><title>Shot 3: 130°</title></circle></svg>'));
});

test('notes report skipped frames; the history note shows a save error', () => {
  assert.ok(reportNotes(analyze(shot(), 'right', DT), summary(grade(ms(), 45, 'right')), 2).includes("2 video frames couldn't be read in time and were skipped."));
  assert.equal(missedNote(1), "1 video frame couldn't be read in time and was skipped.");
  assert.equal(historyNote(5, 'E'), 'E');
  assert.ok(historyNote(1).startsWith('Analyze a few more shots'));
});

test('the history note says when old shots were dropped to make room', () => {
  assert.match(historyNote(30, '', 20), /^30 shots saved on this device\. Storage was nearly full, so the 20 oldest were removed\./);
});
