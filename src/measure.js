// @ts-check
// Raw readings: one value per rule, taken at the shot's moments, with how well the joints behind it were seen.
// No grading here: ranges, margins and verdicts live in rules.js / scoring.js.
import { SIDE, LEGS } from './kinematics.js';

export const MIN_JUMP = 0.03; // body-height fraction the head must rise before we call it a jump; below it timing is NaN
export const HOLD_MIN_S = 0.3; // a follow-through this long passes; a clip cut before it can't be graded

/**
 * @param {import('./contracts.js').Track} K
 * @param {import('./contracts.js').Series} s
 * @param {import('./contracts.js').Moments} mo
 * @param {import('./contracts.js').Hand} hand
 * @returns {Record<import('./contracts.js').RuleId, import('./contracts.js').Measurement>}
 */
export function measure(K, s, mo, hand) {
  const S = SIDE[hand], G = SIDE[hand === 'right' ? 'left' : 'right'];
  /** @param {number} i @param {...number} js */
  const conf = (i, ...js) => (i < 0 ? 0 : Math.min(...js.map(j => K[j][i].c)));
  /** @param {number} i @param {number[]} a @param {number[]} b */
  const either = (i, a, b) => Math.max(conf(i, ...a), conf(i, ...b)); // left or right side, whichever was seen
  const { dip, set, top, release, snap, hold, gTop, apex, eMax, held, jump, late, cut } = mo;
  const clipped = cut && held < HOLD_MIN_S;
  return {
    knee: { frame: dip, v: s.knee[dip], conf: Math.max(conf(dip, ...LEGS[0]), conf(dip, ...LEGS[1])) },
    setElbow: { frame: set, v: s.elbow[set], conf: conf(set, S.sh, S.el, S.wr) },
    alignment: { frame: set, v: s.flare[set], conf: conf(set, S.sh, S.el, S.wr, G.sh) },
    extension: { frame: top, v: eMax, conf: conf(top, S.sh, S.el, S.wr) },
    releaseHeight: { frame: release, v: s.arm[release], conf: conf(release, S.hip, S.sh, S.el) },
    wristSnap: { frame: snap, v: 180 - s.wrist[snap], conf: conf(snap, S.el, S.wr, S.idx) },
    hold: { frame: hold, v: held, conf: clipped ? 0 : conf(hold, S.sh, S.el, S.wr),
      nograde: clipped ? 'Not graded: the clip ended (or lost your arm) during the follow-through. Keep filming 1 s after the release.' : undefined },
    guideHand: { frame: gTop, v: s.guide[gTop] - s.guide[set], conf: Math.min(conf(set, G.sh, G.el, G.wr), conf(gTop, G.sh, G.el, G.wr)) },
    timing: { frame: apex, v: jump >= MIN_JUMP ? late : NaN, conf: Math.min(either(dip, [27], [28]), either(apex, [27], [28])) },
    lean: { frame: release, v: s.lean[release], conf: either(release, [11, 23], [12, 24]) },
  };
}
