// @ts-check
// Draws the tracked pose over the video: the skeleton with the shooting arm in red, and the elbow and knee angles.
import { PoseLandmarker, DrawingUtils } from '../vendor/vision_bundle.mjs';
import { SIDE } from './kinematics.js';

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
    du.drawConnectors(lm, PoseLandmarker.POSE_CONNECTIONS, { color: 'rgba(255,255,255,.8)', lineWidth: 1.5 * s });
    du.drawConnectors(lm, [[S.sh, S.el], [S.el, S.wr], [S.wr, S.idx]].map(([start, end]) => ({ start, end })), { color: '#ff4b3e', lineWidth: 3.5 * s });
    du.drawLandmarks(lm, { color: '#ff4b3e', radius: 1.2 * s, lineWidth: 0 });
  }
  if (!angles) return;
  ctx.font = `700 ${13 * s}px Kalam, sans-serif`; ctx.lineWidth = 3 * s; ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
  for (const [j, v] of [[S.el, elbow], [S.kn, knee]]) {
    if (v === undefined || isNaN(v)) continue;
    const x = lm[j].x * width + 8 * s, y = lm[j].y * height, txt = `${Math.round(v)}°`;
    ctx.strokeText(txt, x, y); ctx.fillText(txt, x, y);
  }
}
