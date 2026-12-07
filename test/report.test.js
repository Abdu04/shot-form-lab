import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crowdNote, renderRows, renderFocus, sparkline, reportNotes, historyNote, missedNote, rangeBar, renderTimeline, splitShown, INK, shotSummary, shotsCsv,
  TRENDS_EMPTY } from '../src/report.js';
import { grade, rank, summary } from '../src/scoring.js';
import { trends } from '../src/history.js';
import { analyze } from '../src/analyze.js';
import { ms } from './fixtures/readings.js';
import { RULES } from '../src/rules.js';
import { shot, DT } from './fixtures/shot.js';

test('rows show every status with its chip and gap', () => {
  const rows = renderRows(grade(ms({ knee: 138, extension: NaN, guideHand: 65 }), 90, 'right'));
  for (const s of ['Borderline', 'Not graded', 'Not measured', 'Work on this', '<dd class="gap">35°</dd>']) assert.ok(rows.includes(s), s);
});

test('focus gives the top two a why and a drill, and names the knock-ons', () => {
  const m3 = grade(ms({ knee: 170, setElbow: 112, guideHand: 65, lean: 40 }), 90, 'right'), f = renderFocus(rank(m3), m3);
  assert.equal(f.split('Why it matters:').length - 1, 2); assert.equal(f.split('Drill:').length - 1, 2);
  assert.ok(f.includes('Fixing this should also help your elbow at the set point.'));
  assert.ok(renderFocus([], []).includes('Nothing to fix on this shot.'));
});

test('sparkline labels every reading and colours the latest by the range', () => {
  const knee = grade(ms(), 45, 'right')[0], t = trends([{ at: 1, v: { knee: 120 } }, { at: 2, v: { knee: 140 } }, { at: 3, v: { knee: 130 } }], [knee])[0];
  assert.ok(sparkline(t, 3).includes('aria-label="Knee bend at the dip, oldest to newest: 120°, 140°, 130°"'));
  assert.ok(sparkline(t, 3).trimEnd().endsWith(`fill="${INK.ok}"><title>Shot 3: 130°</title></circle></svg>`));
});

test('notes report skipped frames; the history note shows a save error', () => {
  assert.ok(reportNotes(analyze(shot(), 'right', DT), summary(grade(ms(), 45, 'right')), 2).includes('2 frames were skipped because the video was slow to load them.'));
  assert.equal(missedNote(1), '1 frame was skipped because the video was slow to load it.');
  assert.equal(historyNote(5, true, 'E'), 'E');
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

test('a reading that rounds to zero has no direction', () => {
  const show = (/** @type {string} */ k, /** @type {number} */ v) => RULES.find(r => r.id === k).show(v);
  assert.equal(show('alignment', 0.3), '0°');
  assert.equal(show('alignment', -4), '4° in');
  assert.equal(show('timing', -0.001), '0.00 s at peak');
  assert.equal(show('timing', -0.05), '0.05 s before peak');
  assert.equal(show('timing', 0.08), '0.08 s after peak');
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

test('the history note counts the saved shots and says whether this one is among them', () => {
  assert.equal(historyNote(0, false), 'No saved shots.');
  assert.equal(historyNote(1, true), 'Saved on this device.');
  assert.equal(historyNote(6, true), '6 shots on this device, including this one.');
  assert.equal(historyNote(1, false), "1 shot on this device. This one isn't counted.");
  assert.equal(historyNote(30, true, '', 20), '30 shots on this device, including this one. Storage was nearly full, so the 20 oldest were removed.');
  assert.match(TRENDS_EMPTY, /Trends start with your second shot\./);
});

test('on the sample shot the history note says the sample is not counted', () => {
  assert.equal(historyNote(0, false, '', 0, true), "The sample isn't saved.");
  assert.equal(historyNote(1, false, '', 0, true), "1 shot on this device. The sample isn't counted.");
  assert.equal(historyNote(9, false, '', 0, true), "9 shots on this device. The sample isn't counted.");
});

test('the text summary leads with the score and the fixes, then lists every reading with its mark', () => {
  const m = grade(ms({ knee: 170, setElbow: 112, extension: NaN }), 90, 'right'), text = shotSummary(m, rank(m), summary(m));
  const lines = text.split('\n');
  assert.match(lines[0], /^Shot Form Lab: \d+ of \d+ on target$/);
  assert.equal(lines[2], 'Fix first');
  assert.match(lines[3], /^1\. Knee bend at the dip: 170°, 35° outside the range \(pro 100–135°\)$/);
  assert.ok(lines.includes('– Arm extension: not measured'));
  assert.ok(lines.includes('– Elbow alignment: 0° (pro within 20°), not graded'), 'side-on alignment is shown but not graded');
  assert.ok(lines.some(l => l.startsWith('✓ Release height: ')));
  assert.ok(shotSummary([], [], { graded: 0, onTarget: 0, borderline: 0, notGraded: 0, total: 0 }).includes('Nothing to fix on this shot.'));
});

test('the CSV has a header with units and signs, local date and time, and blanks for ungraded readings', () => {
  const at = new Date(2026, 10, 20, 17, 5).getTime(), csv = shotsCsv([{ at, v: { knee: 121.5, alignment: -4 } }, { at: at + 86400000, v: {} }]);
  assert.ok(csv.startsWith('\uFEFF'), 'a byte-order mark, so spreadsheet apps read the degree signs');
  const [head, first, second] = csv.slice(1).trim().split('\r\n');
  assert.match(head, /^Date,Time,Knee bend at the dip \(°\),/);
  assert.ok(head.includes('"Elbow alignment (°, + = out)"'), 'a header holding a comma is quoted');
  assert.ok(head.includes('"Release timing (s, + = after peak)"'));
  assert.equal(first.split(',').slice(0, 5).join(','), '2026-11-20,17:05,121.5,,-4');
  assert.equal(second, '2026-11-21,17:05' + ','.repeat(10));
});

test('the crowd note says who was tracked only when there was a choice', () => {
  assert.deepEqual(crowdNote(null), []);
  assert.deepEqual(crowdNote({ players: 1, reason: 'one' }), []);
  assert.match(crowdNote({ players: 2, reason: 'shot' })[0], /^2 players in view\. Tracking the one who shot/);
  assert.match(crowdNote({ players: 2, reason: 'fallback' })[0], /neither clearly shot/);
  assert.match(crowdNote({ players: 3, reason: 'fallback' })[0], /none clearly shot/);
  assert.deepEqual(crowdNote({ players: 1, reason: 'manual' }), ['Tracking the player you picked.']);
});
