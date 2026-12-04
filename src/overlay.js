// @ts-check
// The tracked pose over the video, built to stay readable on bright courts, dark clothes and sunlight: every line, dot
// and arc sits on a dark casing, readings sit on solid tags placed clear of each other, and sizes are in screen pixels
// whatever the video's resolution. layoutPose works out what goes where (pure, tested); drawPose paints it.
import { SIDE, LEGS, MIN_VIS } from './kinematics.js';
import { placeTags, segmentHitsRect } from './labels.js';

/** @typedef {import('./labels.js').Rect} Rect */

export const COLOR = { bone: '#F1F5F9', arm: '#F59E0B', leg: '#60A5FA', casing: 'rgba(0,0,0,.55)', tag: 'rgba(11,14,20,.86)',
  tagEdge: 'rgba(241,245,249,.2)', text: '#F1F5F9' };
/** Sizes in CSS pixels; layoutPose multiplies them by `unit`, the canvas pixels per CSS pixel. */
export const SIZE = { bone: 2, arm: 4, leg: 3, casing: 3, joint: 2.5, armJoint: 3.5, ring: 1.5, arc: 18, arcLine: 2.5,
  font: 13, tagH: 22, pad: 7, key: 10, keyGap: 5, gap: 6, margin: 8, diamond: 7 };
export const FAINT = 0.35; // opacity for a joint MediaPipe flags as hidden: drawn, but not as if it were seen
// the body without face, fingers and heels: those points are noisy and say nothing about the shot
const BODY = [[11, 12], [11, 23], [12, 24], [23, 24], [11, 13], [13, 15], [15, 19], [12, 14], [14, 16], [16, 20],
  [23, 25], [25, 27], [27, 31], [24, 26], [26, 28], [28, 32]];
const JOINTS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const CORNERS = 4; // where the phase label may sit: top-left, top-right, bottom-left, bottom-right

/** @typedef {{ x1: number, y1: number, x2: number, y2: number, ids: number[], faint: boolean, width: number }} Bone */
/** @typedef {{ pts: number[][], faint: boolean, width: number, color: string }} Chain */
/** @typedef {{ x: number, y: number, r: number, start: number, end: number, ccw: boolean, color: string, box: Rect }} Arc */
/** @typedef {{ rect: Rect, text: string, color: string }} Tag */
/**
 * @typedef {{ unit: number, font: number, bones: Bone[], arm: Chain | null, leg: Chain | null,
 *   joints: { x: number, y: number, r: number, color: string, faint: boolean }[], arcs: Arc[], tags: Tag[],
 *   chip: { rect: Rect, text: string } | null }} Plan
 */

/**
 * @param {import('./contracts.js').Frame | undefined} frame
 * @param {{ hand: import('./contracts.js').Hand, skeleton: boolean, angles: boolean, elbow?: number, knee?: number,
 *   phase?: string, width: number, height: number, unit: number, measure: (text: string, px: number) => number,
 *   prev?: Map<string, number> }} o unit = canvas pixels per CSS pixel; measure = text width in canvas pixels;
 *   prev = where the labels went last frame, updated in place so they stay put while you scrub
 * @returns {Plan}
 */
export function layoutPose(frame, { hand, skeleton, angles, elbow, knee, phase, width, height, unit, measure, prev }) {
  const u = (/** @type {number} */ v) => v * unit, font = u(SIZE.font);
  /** @type {Plan} */
  const plan = { unit, font, bones: [], arm: null, leg: null, joints: [], arcs: [], tags: [], chip: null };
  const lm = frame?.lm;
  if (!lm) return plan;
  const P = (/** @type {number} */ j) => [lm[j].x * width, lm[j].y * height];
  const vis = (/** @type {number} */ j) => lm[j].visibility ?? 1, seen = (/** @type {number[]} */ ids) => ids.every(j => vis(j) >= MIN_VIS);
  const S = SIDE[hand], arm = [S.sh, S.el, S.wr, S.idx];
  // the knee reading averages both legs by how well each was seen: mark the better-seen one
  const leg = LEGS.reduce((a, b) => (Math.min(...b.map(vis)) > Math.min(...a.map(vis)) ? b : a));
  const sh = [(lm[11].x + lm[12].x) / 2 * width, (lm[11].y + lm[12].y) / 2 * height];
  const bones = [{ x1: sh[0], y1: sh[1], x2: P(0)[0], y2: P(0)[1], ids: [0, 11, 12] },
    ...BODY.map(([a, b]) => ({ x1: P(a)[0], y1: P(a)[1], x2: P(b)[0], y2: P(b)[1], ids: [a, b] }))]
    .map(b => ({ ...b, faint: !seen(b.ids), width: u(SIZE.bone) }));
  const segments = bones.map(b => [b.x1, b.y1, b.x2, b.y2]);
  if (skeleton) {
    plan.bones = bones;
    plan.leg = { pts: leg.map(P), faint: !seen(leg), width: u(SIZE.leg), color: COLOR.leg };
    plan.arm = { pts: arm.map(P), faint: !seen(arm.slice(0, 3)), width: u(SIZE.arm), color: COLOR.arm };
    plan.joints = JOINTS.map(j => {
      const [x, y] = P(j), onArm = arm.includes(j);
      return { x, y, r: u(onArm ? SIZE.armJoint : SIZE.joint), color: onArm ? COLOR.arm : COLOR.bone, faint: vis(j) < MIN_VIS };
    });
  }
  /** @type {Rect[]} */
  const avoid = [];
  if (phase) {
    const w = u(SIZE.pad * 2 + SIZE.diamond + SIZE.keyGap) + measure(phase, font), h = u(SIZE.tagH), m = u(SIZE.margin);
    const at = (/** @type {number} */ k) => ({ x: k % 2 ? width - m - w : m, y: k > 1 ? height - m - h : m, w, h });
    // keep last frame's corner while it's clear of the body, else the first clear one
    const clear = (/** @type {number} */ k) => !segments.some(s => segmentHitsRect(s, at(k)));
    const last = prev?.get('chip') ?? 0, k = clear(last) ? last : Array.from({ length: CORNERS }, (_, i) => i).find(clear) ?? 0;
    plan.chip = { rect: at(k), text: phase };
    prev?.set('chip', k);
    avoid.push(plan.chip.rect);
  }
  if (!angles) return plan;
  /** @type {import('./labels.js').Tag[]} */
  const wanted = [];
  const texts = /** @type {Record<string, [string, string]>} */ ({});
  for (const [id, v, [a, b, c], color] of /** @type {[string, number | undefined, number[], string][]} */ ([['elbow', elbow, arm, COLOR.arm], ['knee', knee, leg, COLOR.leg]])) {
    if (v === undefined || isNaN(v)) continue;
    const [jx, jy] = P(b), [ax, ay] = P(a), [cx, cy] = P(c), la = Math.hypot(ax - jx, ay - jy), lc = Math.hypot(cx - jx, cy - jy);
    if (!la || !lc) continue;
    const ua = [(ax - jx) / la, (ay - jy) / la], uc = [(cx - jx) / lc, (cy - jy) / lc];
    // the arc stays inside the shorter limb so it never pokes past a joint
    const r = Math.min(u(SIZE.arc), 0.45 * Math.min(la, lc)), start = Math.atan2(ua[1], ua[0]);
    let sweep = Math.atan2(uc[1], uc[0]) - start;
    sweep = sweep > Math.PI ? sweep - 2 * Math.PI : sweep < -Math.PI ? sweep + 2 * Math.PI : sweep;
    const box = { x: jx - r, y: jy - r, w: 2 * r, h: 2 * r };
    plan.arcs.push({ x: jx, y: jy, r, start, end: start + sweep, ccw: sweep < 0, color, box });
    avoid.push(box);
    // the tag would rather sit outside the angle, opposite its bisector; a near-straight limb has no outside, so go
    // perpendicular, away from the middle of the body
    const bis = [ua[0] + uc[0], ua[1] + uc[1]], bl = Math.hypot(bis[0], bis[1]);
    const mid = [(sh[0] + (lm[23].x + lm[24].x) / 2 * width) / 2, (sh[1] + (lm[23].y + lm[24].y) / 2 * height) / 2];
    let dir = /** @type {[number, number]} */ (bl > 0.25 ? [-bis[0] / bl, -bis[1] / bl] : [-ua[1], ua[0]]);
    if (bl <= 0.25 && dir[0] * (jx - mid[0]) + dir[1] * (jy - mid[1]) < 0) dir = [-dir[0], -dir[1]];
    const text = `${Math.round(v)}°`;
    texts[id] = [text, color];
    wanted.push({ id, x: jx, y: jy, w: u(SIZE.pad * 2 + SIZE.key + SIZE.keyGap) + measure(text, font), h: u(SIZE.tagH), dir, gap: r + u(SIZE.gap) });
  }
  const placed = placeTags(wanted, { width, height, margin: u(SIZE.margin), avoid, segments, prev });
  for (const p of placed) prev?.set(p.id, p.angle);
  plan.tags = placed.map(p => ({ rect: p.rect, text: texts[p.id][0], color: texts[p.id][1] }));
  return plan;
}

/** where each canvas's labels went last frame */
const memory = /** @type {WeakMap<CanvasRenderingContext2D, Map<string, number>>} */ (new WeakMap());

/**
 * @param {CanvasRenderingContext2D} ctx sized to the video
 * @param {import('./contracts.js').Frame | undefined} frame nothing to draw: just clears
 * @param {{ hand: import('./contracts.js').Hand, skeleton: boolean, angles: boolean, elbow?: number, knee?: number,
 *   phase?: string, unit: number }} opts unit = canvas pixels per CSS pixel at the size the video is shown
 */
export function drawPose(ctx, frame, opts) {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  if (!frame?.lm) return;
  let prev = memory.get(ctx);
  if (!prev) memory.set(ctx, (prev = new Map()));
  ctx.font = `600 ${SIZE.font * opts.unit}px Archivo, sans-serif`;
  paint(ctx, layoutPose(frame, { ...opts, width, height, prev, measure: text => ctx.measureText(text).width }));
}

/** @param {CanvasRenderingContext2D} ctx @param {Plan} p */
function paint(ctx, p) {
  const u = (/** @type {number} */ v) => v * p.unit, casing = u(SIZE.casing);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const path = (/** @type {number[][]} */ pts) => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); };
  const line = (/** @type {number[][]} */ pts, /** @type {string} */ color, /** @type {number} */ w, faint = false) => {
    ctx.globalAlpha = faint ? FAINT : 1; ctx.strokeStyle = color; ctx.lineWidth = w; path(pts); ctx.stroke();
  };
  const chains = [p.leg, p.arm].filter(c => c !== null);
  // every casing before any colour, so a limb's casing never cuts across another limb's line
  for (const b of p.bones) line([[b.x1, b.y1], [b.x2, b.y2]], COLOR.casing, b.width + casing, b.faint);
  for (const c of chains) line(c.pts, COLOR.casing, c.width + casing, c.faint);
  for (const a of p.arcs) { ctx.globalAlpha = 1; ctx.strokeStyle = COLOR.casing; ctx.lineWidth = u(SIZE.arcLine) + casing; ctx.beginPath(); ctx.arc(a.x, a.y, a.r, a.start, a.end, a.ccw); ctx.stroke(); }
  for (const b of p.bones) line([[b.x1, b.y1], [b.x2, b.y2]], COLOR.bone, b.width, b.faint);
  for (const c of chains) line(c.pts, c.color, c.width, c.faint);
  for (const j of p.joints) {
    ctx.globalAlpha = j.faint ? FAINT : 1;
    ctx.fillStyle = COLOR.casing; ctx.beginPath(); ctx.arc(j.x, j.y, j.r + u(SIZE.ring), 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = j.color; ctx.beginPath(); ctx.arc(j.x, j.y, j.r, 0, 2 * Math.PI); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const a of p.arcs) { ctx.strokeStyle = a.color; ctx.lineWidth = u(SIZE.arcLine); ctx.beginPath(); ctx.arc(a.x, a.y, a.r, a.start, a.end, a.ccw); ctx.stroke(); }
  const panel = (/** @type {Rect} */ r) => {
    ctx.fillStyle = COLOR.tag; ctx.strokeStyle = COLOR.tagEdge; ctx.lineWidth = u(1);
    ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, u(4)); ctx.fill(); ctx.stroke();
  };
  ctx.textBaseline = 'middle'; ctx.fillStyle = COLOR.text;
  for (const t of p.tags) {
    const { x, y, h } = t.rect, mid = y + h / 2;
    panel(t.rect);
    ctx.strokeStyle = t.color; ctx.lineWidth = u(2.5); ctx.beginPath(); ctx.moveTo(x + u(SIZE.pad), mid); ctx.lineTo(x + u(SIZE.pad + SIZE.key), mid); ctx.stroke();
    ctx.fillStyle = COLOR.text; ctx.fillText(t.text, x + u(SIZE.pad + SIZE.key + SIZE.keyGap), mid + u(0.5));
  }
  if (p.chip) {
    const { x, y, h } = p.chip.rect, mid = y + h / 2, d = u(SIZE.diamond) / 2, cx = x + u(SIZE.pad) + d;
    panel(p.chip.rect);
    ctx.fillStyle = COLOR.arm; ctx.beginPath(); ctx.moveTo(cx, mid - d); ctx.lineTo(cx + d, mid); ctx.lineTo(cx, mid + d); ctx.lineTo(cx - d, mid); ctx.fill();
    ctx.fillStyle = COLOR.text; ctx.fillText(p.chip.text, x + u(SIZE.pad + SIZE.diamond + SIZE.keyGap), mid + u(0.5));
  }
}
