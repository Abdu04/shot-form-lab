// @ts-check
// Who to analyse when more than one person is in the clip. MediaPipe reports up to a few poses a frame, in no fixed
// order and with no idea who has the ball. Here they're linked into tracks across the whole clip, each track is scored
// on the shot it contains (the ball held overhead with a bent elbow, then that arm straightening above the head), and
// the analysis gets the shooter's poses only. A frame where the shooter wasn't seen stays empty: it is never filled
// with whoever else was there. Pure and deterministic: the whole clip is in hand before anything is chosen.
import { angle, median, MIN_VIS } from './kinematics.js';

/** @typedef {import('./contracts.js').Person} Person @typedef {import('./contracts.js').RawFrame} RawFrame
 * @typedef {import('./contracts.js').Frame} Frame */
/** A plausible person in one frame: torso centre x/y (0..1), body scale s (frame heights), box (0..1), mean visibility,
 * and k, their place in that frame's list. @typedef {{ k: number, x: number, y: number, s: number, vis: number,
 *   box: { x0: number, y0: number, x1: number, y1: number } }} Cand */
/** @typedef {{ id: number, frames: number[], ks: number[] }} Track one person across the clip: frame i, list place k */
/** @typedef {{ tracks: Track[], cand: Cand[][], aspect: number }} Linked */

const BODY = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
export const MIN_JOINTS = 6; // of the 13 body joints, seen: fewer is a guess, or a half body at the edge of the frame
export const MIN_HEIGHT = 0.08; // of the frame's height: anyone smaller is too small to measure
export const BG_SHARE = 0.4; // a track under this share of the biggest track's size is in the background
export const SAME = 0.5; // two poses in one frame whose boxes overlap this much (IoU) are the same person listed twice
export const GATE = 0.35; // body heights a person may move between frames and still be the same track
export const GATE_PER_S = 1; // ...plus this many per second unseen
export const LOST_S = 0.5; // a track ends after this long unseen
export const STITCH_S = 1; // the shooter's track is joined to one that starts within this long after it ends, nearby
export const MIN_TRACK_S = 0.3; // a track shorter than this is a misdetection: never counted as a player
export const SET_MAX = 120; // elbow angle (°) at most with both hands overhead: the ball held at the set point
export const TRAVEL_MIN = 20, TRAVEL_FULL = 60; // degrees the elbow opens above the shoulder: no shot below MIN, a clear one at FULL
export const HOLD_GAP = 1; // hands at most this many torso lengths apart (in the picture) are both on the ball
export const DOUBLE_MAX = 3; // frames a stitched track may overlap the shooter's, in the same place (one person listed twice)
export const CLEAR_SHOT = 0.5; // a shot cue at least this strong (or the ball held at the set point) names the shooter

const vis = (/** @type {import('./contracts.js').Landmark} */ p) => Math.min(p.visibility ?? 1, p.presence ?? 1);
const mean = (/** @type {number[]} */ v) => v.reduce((a, b) => a + b, 0) / v.length;

/**
 * Where a pose is and whether it's worth considering: enough of the body seen, a shoulder and a hip among it, and big
 * enough to measure. Null for anything else.
 * @param {Person | null | undefined} p @param {number} aspect the frame's width / height
 * @returns {Omit<Cand, 'k'> | null}
 */
export function candidate(p, aspect) {
  const lm = p?.lm;
  if (!lm || lm.length !== 33 || !p?.w) return null;
  const seen = (/** @type {number} */ j) => vis(lm[j]) >= MIN_VIS;
  const ok = BODY.filter(seen);
  if (ok.length < MIN_JOINTS || !(seen(11) || seen(12)) || !(seen(23) || seen(24))) return null;
  const xs = ok.map(j => lm[j].x), ys = ok.map(j => lm[j].y);
  const box = { x0: Math.max(0, Math.min(...xs)), y0: Math.max(0, Math.min(...ys)), x1: Math.min(1, Math.max(...xs)), y1: Math.min(1, Math.max(...ys)) };
  const sh = [11, 12].filter(seen), hp = [23, 24].filter(seen), at = (/** @type {number[]} */ js, /** @type {'x' | 'y'} */ c) => mean(js.map(j => lm[j][c]));
  const torso = Math.hypot((at(sh, 'x') - at(hp, 'x')) * aspect, at(sh, 'y') - at(hp, 'y'));
  // legs out of view shrink the box, so the torso sets a floor on the body's size
  const s = Math.max(Math.max(...ys) - Math.min(...ys), 2.5 * torso);
  if (s < MIN_HEIGHT) return null;
  return { x: at([...sh, ...hp], 'x'), y: at([...sh, ...hp], 'y'), s, vis: mean(BODY.map(j => vis(lm[j]))), box };
}

/** Box overlap, intersection over union. @param {Cand['box']} a @param {Cand['box']} b */
const iou = (a, b) => {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (w <= 0 || h <= 0) return 0;
  const i = w * h;
  return i / ((a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - i);
};

/** One frame's plausible people, each listed once (the better-seen copy wins). @param {Person[]} people @param {number} aspect */
function frameCands(people, aspect) {
  /** @type {Cand[]} */
  const all = [];
  people.forEach((p, k) => { const c = candidate(p, aspect); if (c) all.push({ k, ...c }); });
  all.sort((a, b) => b.vis - a.vis || a.k - b.k);
  return all.filter((c, i) => !all.slice(0, i).some(d => iou(c.box, d.box) > SAME));
}

/** Distance between two candidates in body heights, x scaled to the frame's shape. */
const apart = (/** @type {{ x: number, y: number }} */ a, /** @type {{ x: number, y: number }} */ b, /** @type {number} */ s, /** @type {number} */ aspect) =>
  Math.hypot((a.x - b.x) * aspect, a.y - b.y) / s;

/**
 * Links everyone into tracks, frame to frame: each track goes to the candidate nearest where it was heading, closest
 * pairs first, with a penalty for a sudden change of size. A track that goes unseen for LOST_S ends.
 * @param {RawFrame[]} raw @param {{ aspect?: number, dt?: number }} [o]
 * @returns {Linked}
 */
export function link(raw, { aspect = 1, dt = 1 / 30 } = {}) {
  const cand = raw.map(f => frameCands(f.people ?? [], aspect)), lost = Math.round(LOST_S / dt);
  /** @type {(Track & { x: number, y: number, s: number, vx: number, vy: number, last: number })[]} */
  const live = [];
  /** @type {Track[]} */
  const tracks = [];
  cand.forEach((cs, i) => {
    /** @type {[number, typeof live[number], Cand][]} */
    const pairs = [];
    for (const T of live) {
      const gap = i - T.last;
      if (gap > lost) continue;
      const px = T.x + T.vx * gap, py = T.y + T.vy * gap;
      for (const c of cs) {
        const d = apart(c, { x: px, y: py }, Math.max(T.s, c.s), aspect), size = Math.abs(Math.log(c.s / T.s));
        if (d <= GATE + GATE_PER_S * (gap - 1) * dt && size < Math.log(1.6)) pairs.push([d + 0.5 * size, T, c]);
      }
    }
    pairs.sort((a, b) => a[0] - b[0] || a[1].id - b[1].id || a[2].k - b[2].k);
    const usedT = new Set(), usedC = new Set();
    for (const [, T, c] of pairs) {
      if (usedT.has(T) || usedC.has(c)) continue;
      usedT.add(T); usedC.add(c);
      const gap = i - T.last;
      Object.assign(T, { vx: (c.x - T.x) / gap, vy: (c.y - T.y) / gap, x: c.x, y: c.y, s: 0.7 * T.s + 0.3 * c.s, last: i });
      T.frames.push(i); T.ks.push(c.k);
    }
    for (const c of cs) {
      if (usedC.has(c)) continue;
      const T = { id: tracks.length, frames: [i], ks: [c.k], x: c.x, y: c.y, s: c.s, vx: 0, vy: 0, last: i };
      live.push(T); tracks.push(T);
    }
  });
  return { tracks: tracks.map(({ id, frames, ks }) => ({ id, frames, ks })), cand, aspect };
}

/** A track's candidate in frame i, if it has one there. @param {Linked} L @param {Track} T @param {number} i */
const candOf = (L, T, i) => { const n = T.frames.indexOf(i); return n < 0 ? undefined : L.cand[i].find(c => c.k === T.ks[n]); };

/**
 * What a track does that a shooter does, from its world landmarks: `shot` 0..1 = how far an elbow opened while its
 * hand was above the shoulder, starting from a set-point bend; `set` = both hands overhead, close together, an elbow
 * bent: the ball held at the set point. Either arm, so a wrong hand setting doesn't lose the shooter.
 * @param {RawFrame[]} raw @param {Track} T @param {Linked} L
 */
function cues(raw, T, L) {
  const ps = T.frames.map((i, n) => /** @type {Person} */ ((raw[i].people ?? [])[T.ks[n]]));
  let travel = 0, set = false;
  for (const [sh, el, wr] of [[12, 14, 16], [11, 13, 15]]) {
    const seen = (/** @type {Person} */ p, /** @type {number[]} */ js) => js.every(j => vis(p.lm[j]) >= MIN_VIS);
    const raw3 = ps.map(p => (seen(p, [sh, el, wr]) ? angle(p.w[sh], p.w[el], p.w[wr]) : NaN));
    const e = raw3.map((_, n) => median(raw3.slice(Math.max(0, n - 1), n + 2))); // one jittery frame can't make a shot
    let lo = Infinity;
    ps.forEach((p, n) => {
      if (isNaN(e[n]) || !(p.w[wr].y < p.w[sh].y)) return;
      lo = Math.min(lo, e[n]);
      if (lo <= SET_MAX) travel = Math.max(travel, e[n] - lo);
    });
  }
  ps.forEach((p, n) => {
    if (set || ![11, 12, 13, 14, 15, 16, 23, 24].every(j => vis(p.lm[j]) >= MIN_VIS)) return;
    const up = p.w[15].y < p.w[11].y && p.w[16].y < p.w[12].y;
    const bent = Math.min(angle(p.w[12], p.w[14], p.w[16]), angle(p.w[11], p.w[13], p.w[15])) <= SET_MAX;
    const x = (/** @type {number} */ j) => p.lm[j].x * L.aspect, y = (/** @type {number} */ j) => p.lm[j].y;
    const torso = Math.hypot((x(11) + x(12) - x(23) - x(24)) / 2, (y(11) + y(12) - y(23) - y(24)) / 2);
    set = up && bent && Math.hypot(x(15) - x(16), y(15) - y(16)) <= HOLD_GAP * torso;
  });
  return { shot: Math.min(1, Math.max(0, (travel - TRAVEL_MIN) / (TRAVEL_FULL - TRAVEL_MIN))), set };
}

/**
 * @typedef {{ id: number, from: number, to: number, n: number, size: number, vis: number, flicker: boolean,
 *   background: boolean, shot: number, set: boolean, score: number }} TrackInfo
 * @typedef {'none' | 'one' | 'shot' | 'fallback' | 'manual'} Reason none: nobody found; one: one player; shot: the
 *   player who shot; fallback: nobody clearly shot, so the steadiest, biggest player; manual: the one the user picked
 * @typedef {{ frames: Frame[], chosen: number, members: number[], reason: Reason, players: number, tracks: TrackInfo[] }} Selection
 *   chosen: the track picked; members: it and the tracks stitched to it; players: the most players seen at once
 */

/**
 * Picks the shooter (or the locked track) and returns their poses as analysis frames.
 * @param {RawFrame[]} raw @param {Linked} L @param {{ dt?: number, lock?: number }} [o] lock: a track id the user picked
 * @returns {Selection}
 */
export function choose(raw, L, { dt = 1 / 30, lock = -1 } = {}) {
  const seenFrames = L.cand.filter(c => c.length).length || 1;
  const base = L.tracks.map(T => {
    const cs = T.frames.map(i => /** @type {Cand} */ (candOf(L, T, i)));
    return { T, size: median(cs.map(c => c.s)), vis: mean(cs.map(c => c.vis)), flicker: T.frames.length * dt < MIN_TRACK_S };
  });
  const biggest = Math.max(0, ...base.filter(b => !b.flicker).map(b => b.size));
  /** @type {TrackInfo[]} */
  const info = base.map(({ T, size, vis: v, flicker }) => {
    const background = !flicker && size < BG_SHARE * biggest, c = cues(raw, T, L);
    // the shot dominates; then the ball held overhead; then how much of the clip they're in, how big, how well seen
    const score = 3 * c.shot + 1.5 * +c.set + 0.5 * (T.frames.length / seenFrames) + 0.3 * (biggest ? size / biggest : 0) + 0.2 * v;
    return { id: T.id, from: T.frames[0], to: /** @type {number} */ (T.frames.at(-1)), n: T.frames.length, size, vis: v, flicker, background, ...c, score };
  });
  const pool = info.filter(t => !t.flicker && !t.background);
  // one person split into several tracks (lost and found again) is still one player: count who's seen at the same time
  const players = Math.max(0, ...raw.map((_, i) => pool.filter(t => L.tracks[t.id].frames.includes(i)).length));
  /** @type {TrackInfo | undefined} */
  let pick;
  /** @type {Reason} */
  let reason;
  if (lock >= 0 && info[lock]) { pick = info[lock]; reason = 'manual'; }
  else if (pool.length) {
    pick = pool.reduce((a, b) => (b.score > a.score ? b : a));
    reason = players < 2 ? 'one' : pick.shot >= CLEAR_SHOT || pick.set ? 'shot' : 'fallback';
  } else if (info.length) { pick = info.reduce((a, b) => (b.n > a.n ? b : a)); reason = 'one'; } // only fleeting detections
  else reason = 'none';

  const members = pick ? stitch(L, info, pick.id, dt) : [];
  /** @type {Map<number, Person>} */
  const own = new Map();
  // the chosen track first: where a stitched track doubles it for a frame, the chosen one's pose stands
  for (const id of [pick?.id ?? -1, ...members]) L.tracks[id]?.frames.forEach((i, n) => { if (!own.has(i)) own.set(i, /** @type {Person} */ ((raw[i].people ?? [])[L.tracks[id].ks[n]])); });
  const frames = raw.map((f, i) => {
    const p = own.get(i);
    return p ? { t: f.t, lm: p.lm, w: p.w } : f.missed ? { t: f.t, missed: f.missed } : { t: f.t };
  });
  return { frames, chosen: pick?.id ?? -1, members, reason, players, tracks: info };
}

/**
 * The chosen track, joined to tracks that carry on where it left off: no overlap in time (two tracks seen at once are
 * two people), within STITCH_S, and close to where it was last seen. Background tracks are never joined.
 * @param {Linked} L @param {TrackInfo[]} info @param {number} id @param {number} dt @returns {number[]}
 */
function stitch(L, info, id, dt) {
  const members = [id], far = Math.round(STITCH_S / dt);
  const span = () => {
    const fs = members.flatMap(m => L.tracks[m].frames);
    return { from: Math.min(...fs), to: Math.max(...fs), has: new Set(fs) };
  };
  for (;;) {
    const { from, to, has } = span();
    const first = /** @type {Cand} */ (candOf(L, L.tracks[members.find(m => L.tracks[m].frames.includes(from)) ?? id], from));
    const last = /** @type {Cand} */ (candOf(L, L.tracks[members.find(m => L.tracks[m].frames.includes(to)) ?? id], to));
    /** @type {[number, number] | null} */
    let near = null;
    for (const t of info) {
      if (members.includes(t.id) || t.background) continue;
      const T = L.tracks[t.id], both = T.frames.filter(i => has.has(i));
      // seen at the same time as the shooter means someone else, unless it's a frame or two in the same place: the
      // detector listing one person twice, at the moment one track hands over to the next
      if (both.length > DOUBLE_MAX || both.some(i => !members.some(m => { const a = candOf(L, L.tracks[m], i), b = candOf(L, T, i);
        return a && b && apart(a, b, Math.max(a.s, b.s), L.aspect) <= GATE; }))) continue;
      const own = T.frames.filter(i => !has.has(i));
      if (!own.length) continue;
      const tFrom = own[0], tTo = /** @type {number} */ (own.at(-1));
      const after = tFrom > to - DOUBLE_MAX && tFrom > from && tFrom - to <= far, before = tTo < from + DOUBLE_MAX && tTo < to && from - tTo <= far;
      if (!after && !before) continue;
      const end = after ? /** @type {Cand} */ (candOf(L, T, tFrom)) : /** @type {Cand} */ (candOf(L, T, tTo));
      const ref = after ? last : first, gap = Math.max(1, after ? tFrom - to : from - tTo);
      const d = apart(end, ref, Math.max(end.s, ref.s), L.aspect);
      if (d <= GATE + GATE_PER_S * gap * dt && (!near || d < near[0])) near = [d, t.id];
    }
    if (!near) return members.sort((a, b) => a - b);
    members.push(near[1]);
  }
}

/**
 * The track of the person at (x, y) in frame i (0..1 image coordinates), for a tap on the video: the box under the
 * point, else the nearest person within half a body height. -1 for nobody.
 * @param {Linked} L @param {number} i @param {number} x @param {number} y
 */
export function personAt(L, i, x, y) {
  const cs = L.cand[i] ?? [];
  const inside = cs.filter(c => { const m = 0.1 * c.s; return x >= c.box.x0 - m / L.aspect && x <= c.box.x1 + m / L.aspect && y >= c.box.y0 - m && y <= c.box.y1 + m; });
  const pool = inside.length ? inside : cs.filter(c => apart(c, { x, y }, c.s, L.aspect) <= 0.5);
  if (!pool.length) return -1;
  const c = pool.reduce((a, b) => (apart(b, { x, y }, b.s, L.aspect) < apart(a, { x, y }, a.s, L.aspect) ? b : a));
  return L.tracks.find(T => T.frames.some((f, n) => f === i && T.ks[n] === c.k))?.id ?? -1;
}

/**
 * The people in frame i who can be picked (not misdetections or background), with their boxes and whether they're the
 * one tracked. For the player picker and the ?debug overlay.
 * @param {Linked} L @param {Selection} sel @param {number} i
 * @returns {{ id: number, box: Cand['box'], tracked: boolean, info: TrackInfo }[]}
 */
export function boxesAt(L, sel, i) {
  return L.tracks.flatMap(T => {
    const c = candOf(L, T, i), info = sel.tracks[T.id], tracked = sel.members.includes(T.id);
    return c && (tracked || (!info.flicker && !info.background)) ? [{ id: T.id, box: c.box, tracked, info }] : [];
  }).sort((a, b) => a.box.x0 - b.box.x0);
}

/**
 * Live preview while tracking: the person nearest the one drawn last frame, or to start with the biggest.
 * @param {{ x: number, y: number, s: number } | null} prev @param {Person[]} people @param {number} aspect
 * @returns {{ k: number, c: Cand | null }} k: their place in the list, -1 for nobody
 */
export function follow(prev, people, aspect) {
  const cs = frameCands(people, aspect);
  if (!cs.length) return { k: -1, c: null };
  const c = prev ? cs.reduce((a, b) => (apart(b, prev, b.s, aspect) < apart(a, prev, a.s, aspect) ? b : a)) : cs.reduce((a, b) => (b.s > a.s ? b : a));
  return { k: c.k, c };
}
