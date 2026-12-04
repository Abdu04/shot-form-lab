// @ts-check
// Phase detection: when the dip, set point, release and follow-through happen, and where the camera stood.
// shortcut: phases come from the body, not the ball; add ball tracking if release timing looks off
import { SIDE, argmin, argmax, median, deg, sub } from './kinematics.js';
/** @typedef {import('./contracts.js').Series} Series @typedef {import('./contracts.js').Track} Track
 * @typedef {import('./contracts.js').Hand} Hand @typedef {import('./contracts.js').Moments} Moments */

export const HAND_HINT_M = 0.1; // the other wrist peaking this much higher (m) means the wrong hand is picked
export const SET_WINDOW_S = 1.2; // the set point is looked for up to this long before the hand's peak
export const TOP_WINDOW_S = 0.5; // full extension: up to this long after the peak
export const MIN_ELBOW_TRAVEL = 30; // degrees the elbow must open, set point to full extension, to count as a shot
export const DIP_WINDOW_S = 1.5; // the dip: up to this long before release
export const APEX_WINDOW_S = 0.6; // top of the jump: up to this long after release
export const SNAP_WINDOW_S = 0.5; // wrist snap: up to this long after release
export const GUIDE_AFTER_RELEASE = 3; // frames after release the guide arm is still watched
export const HOLD_TOLERANCE = 15; // degrees short of full extension that still counts as holding the finish
export const GUIDE_SIDE_GAP_M = 0.05; // shooting shoulder this much farther from the camera (m) = filmed from the guide side
export const GUIDE_SIDE_MIN_VIEW = 25; // ...checked only once the camera is this far round from facing you (degrees)
export const ASSUMED_VIEW = 45; // margins used when the angle can't be read: the middle of the supported range

/**
 * Finds the shot's key moments from the per-frame signals.
 * @param {Series} s @param {Hand} hand @param {number} dt seconds between frames
 * @returns {{ moments: Moments, warnings: string[] } | { error: string }}
 */
export function findMoments(s, hand, dt) {
  const { elbow, wrist, guide, knee, wristY, guideWristY, shY, hipY, footY, headY, speed } = s;
  const other = hand === 'right' ? 'left' : 'right', n = elbow.length;
  /** @param {number} x seconds */
  const sec = x => Math.round(x / dt);
  /** @type {string[]} */
  const warnings = [];
  /** @param {number} i */
  const above = i => wristY[i] < shY[i];
  /** @param {number} i hand above mid-chest: excludes holding the ball at the waist */
  const raised = i => wristY[i] < shY[i] / 2;
  // the other hand finishing clearly higher means the wrong hand is picked, or a mirrored selfie video swapped them
  /** @param {number[]} y */
  const highest = y => Math.min(...y.filter(v => !isNaN(v)));
  const Other = other[0].toUpperCase() + other.slice(1);
  const handHint = highest(guideWristY) < highest(wristY) - HAND_HINT_M
    ? `Your ${other} hand went highest: if you shoot ${other}-handed (or the video is mirrored), switch to ${Other} hand.` : '';
  if (handHint) warnings.push(handHint);
  const peak = argmin(wristY, 0, n - 1); // highest hand relative to the body: inside the follow-through
  const set = argmin(elbow, peak - sec(SET_WINDOW_S), peak, raised); // most bent elbow while the ball is up
  const top = argmax(elbow, set, peak + sec(TOP_WINDOW_S)), eMax = elbow[top];
  if (peak < 0 || set < 0 || top < 0 || !(eMax - elbow[set] >= MIN_ELBOW_TRAVEL))
    return { error: `Couldn't find a shooting motion: the arm never went from bent to straight. Film one full shot. ${handHint}`.trim() };
  // release = fastest hand relative to the body, above the shoulder, in the second half of the elbow opening: the
  // ball can't leave a mostly bent arm, and in the air it leaves once the hand starts slowing against the body
  const release = argmax(speed, set, peak, i => above(i) && elbow[i] >= (elbow[set] + eMax) / 2);
  if (release < 0)
    return { error: "Couldn't track your shooting hand going up. Film one full shot with your whole body in frame." };
  let dip = argmax(hipY, release - sec(DIP_WINDOW_S), release); // lowest hips = bottom of the load
  const hipsSeen = dip >= 0;
  if (!hipsSeen) dip = argmin(knee, release - sec(DIP_WINDOW_S), release);
  // an upper-body close-up has no dip: dip and apex stay -1 and the leg readings come out NaN, ungraded
  if (dip < 0) warnings.push('Your hips and legs were out of view, so the leg measurements and jump timing were skipped. Film from head to feet.');
  else if (!hipsSeen) warnings.push('Your hips were hidden, so the dip was found from your knee angle instead.');
  const apex = dip < 0 ? -1 : argmin(footY, dip, release + sec(APEX_WINDOW_S));
  const jump = apex < 0 ? NaN : (footY[dip] - footY[apex]) / (footY[dip] - headY[dip]); // in body heights; NaN if feet or head unseen
  const snap = argmin(wrist, release, release + sec(SNAP_WINDOW_S));
  let hold = release;
  // "holding" = staying near your own full extension, so a short arm isn't also flagged as a dropped arm
  while (hold < n - 1 && elbow[hold + 1] >= eMax - HOLD_TOLERANCE && above(hold + 1)) hold++;
  const held = (hold - release) * dt;
  const cut = hold === n - 1 || isNaN(elbow[hold + 1] + wristY[hold + 1]); // clip ended or arm lost, not dropped
  const gTop = argmax(guide, set, release + GUIDE_AFTER_RELEASE);
  const late = (release - apex) * dt;
  return { moments: { peak, set, top, release, dip, apex, snap, hold, gTop, eMax, held, jump, late, cut }, warnings };
}

/**
 * Camera angle from the shoulder and hip lines between two frames: 0° = facing the camera, 90° = side-on.
 * @param {Track} K @param {Hand} hand @param {number} from @param {number} to frame indexes
 * @returns {{ view: number, known: boolean, warnings: string[] }} view is NaN when the lines can't be read
 */
export function cameraView(K, hand, from, to) {
  const S = SIDE[hand], G = SIDE[hand === 'right' ? 'left' : 'right'];
  /** @type {number[]} */
  const lines = [], nearGap = [];
  for (let i = from; i <= to; i++) {
    for (const [a, b] of [[S.sh, G.sh], [S.hip, G.hip]]) { const L = sub(K[a][i], K[b][i]); lines.push(deg(Math.atan2(Math.abs(L[2]), Math.abs(L[0])))); }
    nearGap.push(K[S.sh][i].z - K[G.sh][i].z); // world z grows away from the camera
  }
  const view = median(lines), known = !isNaN(view), warnings = [];
  if (median(nearGap) > GUIDE_SIDE_GAP_M && view > GUIDE_SIDE_MIN_VIEW)
    warnings.push(`You were filmed from your guide-hand side, so your shooting arm was partly behind your body. Film from your ${hand}-hand side.`);
  if (!known) warnings.push("Couldn't tell the camera angle from this clip, so the margins assume 45°. Keep both shoulders and hips in frame.");
  return { view, known, warnings };
}
