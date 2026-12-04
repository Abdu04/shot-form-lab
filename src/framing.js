// @ts-check
// Framing check: which body parts left the picture. MediaPipe still places a joint that's out of frame, at image
// coordinates outside 0..1, so a cut-off reads as a position, not just as a hidden joint (which could be occlusion).
import { SIDE } from './kinematics.js';

export const OUT_MIN_FRAMES = 3; // out of frame this many frames (0.1 s at 30 fps) is a cut-off, not a one-frame glitch

/**
 * @param {import('./contracts.js').Frame[]} frames
 * @param {import('./contracts.js').Hand} hand
 * @returns {string[]} one warning per edge the body crossed, most damaging first
 */
export function framing(frames, hand) {
  const S = SIDE[hand];
  /** @param {number[]} ids @param {(p: import('./contracts.js').Landmark) => boolean} out */
  const cut = (ids, out) => frames.filter(f => f.lm && ids.some(j => out(/** @type {any} */ (f.lm)[j]))).length >= OUT_MIN_FRAMES;
  return [
    cut([S.wr, S.idx], p => p.y < 0) && 'Your shooting hand went out of the top of the frame, so release and follow-through readings may be off. Step back or tilt the phone up to leave room above your hands.',
    cut([27, 28], p => p.y > 1) && 'Your feet were cut off at the bottom of the frame, so leg and jump readings may be off. Film from head to feet.',
    cut([11, 12, 23, 24], p => p.x < 0 || p.x > 1) && 'You moved out of the side of the frame. Keep the whole shot in view, with room on both sides.',
  ].filter(w => typeof w === 'string');
}
