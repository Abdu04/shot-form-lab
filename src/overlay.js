// @ts-check
// Draws the tracked pose over the video: the skeleton with the shooting arm in amber, and the elbow and knee angles as
// tags keyed with the same line colours the timeline uses.
import { PoseLandmarker, DrawingUtils } from '../vendor/vision_bundle.mjs';
import { SIDE } from './kinematics.js';
import { INK } from './report.js';

const ARM = '#F59E0B', BONE = 'rgba(241,245,249,.75)', TAG = 'rgba(19,24,34,.88)', TAG_EDGE = '#2E374C', TEXT = '#F1F5F9';

/** @type {WeakMap<CanvasRenderingContext2D, DrawingUtils>} one per canvas rather than one per frame drawn */
const utils = new WeakMap();

/**
 * @param {CanvasRenderingContext2D} ctx sized to the video
 * @param {import('./contracts.js').Frame | undefined} frame nothing to draw: just clears
 * @param {{ hand: import('./contracts.js').Hand, skeleton: boolean, angles: boolean, elbow?: number, knee?: number }} opts
 */
export function drawPose(ctx, frame, { hand, skeleton, angles, elbow, knee }) {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  if (!frame?.lm) return;
  const S = SIDE[hand], lm = frame.lm, s = width / 300; // strokes and text scale with the video size
  if (skeleton) {
    let du = utils.get(ctx);
    if (!du) utils.set(ctx, (du = new DrawingUtils(ctx)));
    du.drawConnectors(lm, PoseLandmarker.POSE_CONNECTIONS, { color: BONE, lineWidth: 1.5 * s });
    du.drawLandmarks(lm, { color: BONE, radius: 1 * s, lineWidth: 0 });
    du.drawConnectors(lm, [[S.sh, S.el], [S.el, S.wr], [S.wr, S.idx]].map(([start, end]) => ({ start, end })), { color: ARM, lineWidth: 3.5 * s });
  }
  if (!angles) return;
  ctx.font = `600 ${12 * s}px Archivo, sans-serif`;
  ctx.textBaseline = 'middle';
  for (const [j, v, key] of /** @type {[number, number | undefined, string][]} */ ([[S.el, elbow, INK.elbow], [S.kn, knee, INK.knee]])) {
    if (v === undefined || isNaN(v)) continue;
    const txt = `${Math.round(v)}°`, pad = 5 * s, line = 10 * s, h = 18 * s;
    const w = pad + line + 4 * s + ctx.measureText(txt).width + pad;
    const x = Math.min(width - w - 2 * s, lm[j].x * width + 10 * s), y = lm[j].y * height - h / 2;
    ctx.fillStyle = TAG; ctx.strokeStyle = TAG_EDGE; ctx.lineWidth = 1 * s;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 3 * s); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = key; ctx.lineWidth = 2 * s; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x + pad, y + h / 2); ctx.lineTo(x + pad + line, y + h / 2); ctx.stroke();
    ctx.fillStyle = TEXT; ctx.fillText(txt, x + pad + line + 4 * s, y + h / 2 + 0.5 * s);
  }
}
