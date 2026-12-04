import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRows, renderFocus, sparkline, reportNotes, historyNote, missedNote, rangeBar, renderTimeline, splitShown, INK } from '../src/report.js';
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
  assert.ok(sparkline(t, 3).trimEnd().endsWith(`fill="${INK.ok}"><title>Shot 3: 130°</title></circle></svg>`));
});

test('notes report skipped frames; the history note shows a save error', () => {
  assert.ok(reportNotes(analyze(shot(), 'right', DT), summary(grade(ms(), 45, 'right')), 2).includes("2 video frames couldn't be read in time and were skipped."));
  assert.equal(missedNote(1), "1 video frame couldn't be read in time and was skipped.");
  assert.equal(historyNote(5, 'E'), 'E');
  assert.ok(historyNote(1).startsWith('Analyze a few more shots'));
});

test('range bar labels the band edges inside its scale and places the reading', () => {
  const [knee, , , extension] = grade(ms({ knee: 124 }), 90, 'right');
  const bar = rangeBar(knee); // scale 60–180: band 100–135 at 33.3–62.5%
  assert.ok(bar.includes('class="band" style="left:33.3%;width:29.2%"'));
  assert.ok(bar.includes('>100°</b>') && bar.includes('>135°</b>'));
  assert.ok(bar.includes('class="mk" style="left:53.3%"'));
  assert.equal(rangeBar(extension).split('class="edge"').length - 1, 1, 'an open-ended range has one edge');
  assert.ok(rangeBar(grade(ms({ knee: 200 }), 90, 'right')[0]).includes('class="mk past hi" style="left:100%"'));
  assert.ok(!rangeBar(grade(ms({ knee: NaN }), 90, 'right')[0]).includes('class="mk'));
});

test('readings split into the number and its words', () => {
  assert.deepEqual(splitShown('61° of flex'), ['61°', 'of flex']);
  assert.deepEqual(splitShown('0.43 s'), ['0.43 s', '']);
  assert.deepEqual(splitShown('0.12 s before peak'), ['0.12 s', 'before peak']);
  assert.deepEqual(splitShown('—'), ['—', '']);
});

test('timeline draws both curves, breaks them at gaps, and marks each phase in order', () => {
  const r = analyze(shot(), 'right', DT), html = renderTimeline(r, r.elbow.length);
  assert.deepEqual([...html.matchAll(/data-k="(\w+)"/g)].map(m => m[1]), ['dip', 'set', 'release', 'snap']);
  assert.equal(html.split('<path d="M').length - 1, 2);
  const gap = renderTimeline({ ...r, elbow: r.elbow.map((v, i) => (i === 5 ? NaN : v)) }, r.elbow.length);
  assert.equal((gap.match(/d="[^"]*"/g) ?? [])[1].split('M').length - 1, 2, 'a missing frame starts a new segment');
  const noDip = renderTimeline({ ...r, moments: { ...r.moments, dip: -1 } }, r.elbow.length);
  assert.ok(!noDip.includes('data-k="dip"') && noDip.includes('data-k="set"'), 'a phase that was not found gets no marker');
});

test('the history note says when old shots were dropped to make room', () => {
  assert.match(historyNote(30, '', 20), /^30 shots saved on this device\. Storage was nearly full, so the 20 oldest were removed\./);
});
