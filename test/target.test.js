import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { candidate, link, choose, follow, personAt, boxesAt, LOST_S } from '../src/target.js';
import { analyze } from '../src/analyze.js';
import { shot } from './fixtures/shot.js';
import { place, stander, shooter, crowd, DT } from './fixtures/crowd.js';

const N = 40, ASPECT = 16 / 9;
const pick = (raw, opts = {}) => choose(raw, link(raw, { aspect: ASPECT, dt: DT }), { dt: DT, ...opts });
/** which placed person each output frame came from, by their image x (people are placed far apart) */
const who = frames => frames.map(f => (f.lm ? Math.round(((f.lm[11].x + f.lm[12].x) / 2) * 10) / 10 : null));
const S = shooter(), at = (x, k = 0.6) => S.people.map(p => p && place(p, { cx: x, k }));

test('one person: the frames come through untouched, and the analysis is the same as before', () => {
  const raw = crowd(S.times, [S.people]);
  const sel = pick(raw);
  assert.equal(sel.reason, 'one');
  assert.equal(sel.players, 1);
  assert.deepEqual(sel.frames, shot());
  assert.equal(JSON.stringify(analyze(sel.frames)), JSON.stringify(analyze(shot())));
});

test('a bystander standing still is never picked, whatever order the detector lists people in', () => {
  const raw = crowd(S.times, [at(0.3), stander(N).map(p => place(p, { cx: 0.75, k: 0.6 }))], i => (i % 3 ? [1, 0] : [0, 1]));
  const sel = pick(raw);
  assert.equal(sel.reason, 'shot');
  assert.equal(sel.players, 2);
  assert.deepEqual(new Set(who(sel.frames)), new Set([0.3]));
});

test('a bigger defender contesting with both arms up loses to the shooter', () => {
  const raw = crowd(S.times, [at(0.3, 0.5), stander(N, { arms: 'up' }).map(p => place(p, { cx: 0.6, k: 0.8 }))]);
  const sel = pick(raw);
  assert.equal(sel.reason, 'shot');
  assert.deepEqual(new Set(who(sel.frames)), new Set([0.3]));
});

test('a defender crossing in front during the set point never takes over: those frames are left empty', () => {
  // the defender walks right to left past the shooter; while they overlap, only the defender is detected
  const walk = stander(N).map((p, i) => place(p, { cx: 0.8 - i * 0.02, k: 0.65 }));
  const hidden = i => i >= 13 && i <= 17;
  const raw = crowd(S.times, [at(0.5).map((p, i) => (hidden(i) ? null : p)), walk]);
  const sel = pick(raw);
  for (let i = 13; i <= 17; i++) assert.equal(sel.frames[i].lm, undefined, `frame ${i} should be empty`);
  assert.deepEqual(new Set(who(sel.frames).filter(x => x !== null)), new Set([0.5]));
  assert.ok(!('error' in analyze(sel.frames)), 'the shot still analyses');
});

test('a short occlusion keeps the same track; a long one is stitched back when nobody else is there', () => {
  const short = crowd(S.times, [at(0.4).map((p, i) => (i >= 20 && i < 26 ? null : p))]);
  assert.equal(link(short, { aspect: ASPECT, dt: DT }).tracks.length, 1);
  const gap = Math.ceil(LOST_S / DT) + 4, long = crowd(S.times, [at(0.4).map((p, i) => (i >= 4 && i < 4 + gap ? null : p))]);
  const linked = link(long, { aspect: ASPECT, dt: DT });
  assert.equal(linked.tracks.length, 2);
  const sel = choose(long, linked, { dt: DT });
  assert.equal(sel.frames.filter(f => f.lm).length, N - gap);
});

test('after the release, a rebounder appearing elsewhere is not stitched on when the shooter leaves the frame', () => {
  const gone = i => i > 30, raw = crowd(S.times, [at(0.2).map((p, i) => (gone(i) ? null : p)),
    stander(N).map((p, i) => (i > 32 ? place(p, { cx: 0.8, k: 0.6 }) : null))]);
  const sel = pick(raw);
  assert.deepEqual(new Set(who(sel.frames).filter(x => x !== null)), new Set([0.2]));
  assert.ok(sel.frames.slice(31).every(f => !f.lm));
});

test('the same person listed twice in a frame counts once', () => {
  const raw = crowd(S.times, [at(0.5), at(0.5).map((p, i) => (i % 4 ? null : place(p, { cx: 0.501, k: 1.01 })))]);
  const sel = pick(raw);
  assert.equal(sel.players, 1);
  assert.equal(sel.reason, 'one');
});

test('poses that are mostly guessed, or too small to measure, are not candidates', () => {
  const person = S.people[0];
  assert.ok(candidate(person, ASPECT));
  assert.equal(candidate(place(person, { vis: 0.2 }), ASPECT), null);
  assert.equal(candidate(place(person, { k: 0.1 }), ASPECT), null);
  // a half body cut off at the edge: only a shoulder and an arm in view
  const half = { lm: person.lm.map((p, j) => ({ ...p, visibility: [12, 14, 16, 20].includes(j) ? 0.9 : 0.1 })), w: person.w };
  assert.equal(candidate(half, ASPECT), null);
});

test('someone far in the background is not counted as a player', () => {
  const raw = crowd(S.times, [at(0.4, 0.7), stander(N).map(p => place(p, { cx: 0.85, k: 0.22 }))]);
  const sel = pick(raw);
  assert.equal(sel.players, 1);
  assert.deepEqual(new Set(who(sel.frames)), new Set([0.4]));
});

test('when nobody clearly shoots, the steadiest, largest player is tracked and the pick says so', () => {
  const raw = crowd(S.times, [stander(N).map(p => place(p, { cx: 0.3, k: 0.5 })), stander(N).map(p => place(p, { cx: 0.7, k: 0.65 }))]);
  const sel = pick(raw);
  assert.equal(sel.reason, 'fallback');
  assert.deepEqual(new Set(who(sel.frames)), new Set([0.7]));
});

test('a left-handed shooter is found too: the shot cue reads both arms', () => {
  const L = shooter({ mirror: true }).people.map(p => p && place(p, { cx: 0.3, k: 0.6 }));
  const raw = crowd(S.times, [stander(N, { arms: 'up' }).map(p => place(p, { cx: 0.7, k: 0.7 })), L]);
  assert.deepEqual(new Set(who(pick(raw).frames)), new Set([0.3]));
});

test('a tap picks the person under it, and locking onto them overrides the automatic choice', () => {
  const raw = crowd(S.times, [at(0.3), stander(N).map(p => place(p, { cx: 0.75, k: 0.6 }))], i => (i % 2 ? [1, 0] : [0, 1]));
  const linked = link(raw, { aspect: ASPECT, dt: DT });
  const auto = choose(raw, linked, { dt: DT }), other = linked.tracks.find(t => t.id !== auto.chosen)?.id ?? -1;
  assert.equal(personAt(linked, 10, 0.75, 0.6), other);
  assert.equal(personAt(linked, 10, 0.05, 0.05), -1);
  const sel = choose(raw, linked, { dt: DT, lock: other });
  assert.equal(sel.reason, 'manual');
  assert.deepEqual(new Set(who(sel.frames)), new Set([0.8]));
  const boxes = boxesAt(linked, sel, 10);
  assert.deepEqual(boxes.map(b => b.tracked).sort(), [false, true]);
  assert.ok(boxes.every(b => b.box.x0 < b.box.x1 && b.box.y0 < b.box.y1 && b.box.x0 >= 0 && b.box.x1 <= 1));
});

test('the live preview follows the person it started on, not whoever is listed first', () => {
  const a = at(0.3), b = stander(N).map(p => place(p, { cx: 0.75, k: 0.9 }));
  let prev = null;
  const seen = S.times.map((_, i) => {
    const people = i % 2 ? [b[i], a[i]] : [a[i], b[i]];
    const got = follow(prev ?? { x: 0.3, y: 0.6, s: 0.4 }, people, ASPECT);
    prev = got.c;
    return got.k >= 0 ? Math.round(((people[got.k].lm[11].x + people[got.k].lm[12].x) / 2) * 10) / 10 : null;
  });
  assert.deepEqual(new Set(seen), new Set([0.3]));
  assert.equal(follow(null, [], ASPECT).k, -1);
});

test('frames the video could not be read at stay marked as missed', () => {
  const raw = crowd(S.times, [S.people]);
  raw[5] = { t: raw[5].t, people: [], missed: 'seek' };
  assert.deepEqual(pick(raw).frames[5], { t: raw[5].t, missed: 'seek' });
});

// Real poses: MediaPipe (up to 3 people) on Mixkit clip 44468 (free license), a one-on-one with the defender
// contesting the shot. The detector often finds only one of the two and switches between them, and lists one person
// twice now and then. Compact form: lm = [x, y, visibility], w = [x, y, z, visibility]; face and finger points zeroed.
const real = JSON.parse(readFileSync(new URL('./fixtures/mixkit-44468.json', import.meta.url), 'utf8')).map(f => ({ t: f.t,
  people: f.p.map(p => ({ lm: p.lm.map(([x, y, visibility]) => ({ x, y, z: 0, visibility })), w: p.w.map(([x, y, z, visibility]) => ({ x, y, z, visibility })) })) }));

test('real one-on-one: the lock stays on the shooter through the set point and release, never on the defender', () => {
  const sel = pick(real), x = sel.frames.map(f => (f.lm ? (f.lm[11].x + f.lm[12].x + f.lm[23].x + f.lm[24].x) / 4 : NaN));
  assert.equal(sel.reason, 'shot');
  assert.equal(sel.players, 2);
  // the shooter drives left from x 0.37 to 0.17 and shoots at about frame 42; the defender stays near 0.4-0.5
  for (let i = 25; i <= 50; i++) assert.ok(!(x[i] > 0.3), `frame ${i}: tracked x ${x[i]}`);
  assert.ok(x.slice(30, 50).filter(v => !isNaN(v)).length >= 18, 'the shooter is seen through the shot');
  // the follow-through carries on past the frame where the detector listed the shooter twice
  assert.ok(x.slice(49, 57).filter(v => !isNaN(v)).length >= 6);
});
