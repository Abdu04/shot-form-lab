// @ts-check
// Data contracts between the modules, as JSDoc types (checked by `tsc --noEmit`, no build step).
// Pipeline: pose.js → Frame[] (framing.js checks the edges) → kinematics.js → Track, Series → phases.js → Moments → measure.js → Measurement
// → scoring.js (with rules.js) → Metric[] → report.js; history.js keeps Shot[] and turns them into Trend[].

/** @typedef {{ x: number, y: number, z: number, visibility?: number, presence?: number }} Landmark */
/** One video frame. No lm/w means no person was found; missed: 'seek' means the video couldn't be read there.
 * lm = image landmarks (0..1, y down), w = world landmarks (metres, hip-centred, y down, z away from the camera).
 * @typedef {{ t: number, lm?: Landmark[], w?: Landmark[], missed?: 'seek' }} Frame */
/** One pose the landmarker found: image and world landmarks, as in Frame. @typedef {{ lm: Landmark[], w: Landmark[] }} Person */
/** One video frame as read: everyone found in it, in the landmarker's order (no fixed identity); target.js picks the
 * shooter and turns these into Frames. @typedef {{ t: number, people?: Person[], missed?: 'seek' }} RawFrame */
/** @typedef {'right' | 'left'} Hand */
/** Which way a reading is off its range. @typedef {'high' | 'low'} Side */
/** ok = in range; fix = outside range and margin; close = outside range but inside margin; skip = not graded; na = not measured.
 * @typedef {'ok' | 'fix' | 'close' | 'skip' | 'na'} Status */
/** @typedef {'knee' | 'setElbow' | 'alignment' | 'extension' | 'releaseHeight' | 'wristSnap' | 'hold' | 'guideHand' | 'timing' | 'lean'} RuleId */
/** Smoothed joint position: world x,y,z, image ix,iy, and c = how well it was seen around that frame (0..1).
 * @typedef {{ x: number, y: number, z: number, ix: number, iy: number, c: number }} TrackPoint */
/** Indexed [joint][frame]. @typedef {TrackPoint[][]} Track */
/** Per-frame signals, one value per frame (NaN where unknown). Angles in degrees; *Y heights (world for wrist/shoulder,
 * image for hips/feet/head); speed in m/s.
 * @typedef {{ elbow: number[], arm: number[], wrist: number[], guide: number[], knee: number[], flare: number[], lean: number[],
 *   wristY: number[], guideWristY: number[], shY: number[], hipY: number[], footY: number[], headY: number[], speed: number[] }} Series */
/** Frame indexes of the shot's key moments, plus the derived timings the measurements need.
 * @typedef {{ peak: number, set: number, top: number, release: number, dip: number, apex: number, snap: number, hold: number,
 *   gTop: number, eMax: number, held: number, jump: number, late: number, cut: boolean }} Moments */
/** One raw reading. nograde = why it can't be graded even though it was read, or with v NaN, why it couldn't be read.
 * @typedef {{ v: number, frame: number, conf: number, nograde?: string }} Measurement */
/** Static coaching data for one measurement.
 * @typedef {{ id: RuleId, name: string, part: string, target: string, impact: 1 | 2 | 3, lo: number, hi: number, u: number,
 *   plane: 'sag' | 'front' | null, unit: '°' | ' s', show: (v: number) => string, good: string, why: string,
 *   high?: string, low?: string, na?: string, drill: string | { high: string, low: string } }} Rule */
/** A graded measurement: the rule, the reading, and the verdict. drill is only set on fixes, for the side that's off.
 * @typedef {Omit<Rule, 'drill'> & Measurement & { status: Status, shown: string, margin: string, tip: string, fmt: (v: number) => string,
 *   gap?: string, side?: Side, weight?: number, drill?: string, cause?: RuleId, also?: RuleId[], load?: number }} Metric */
/** @typedef {{ graded: number, onTarget: number, borderline: number, notGraded: number, total: number }} Summary */
/** @typedef {{ error: string } | { moments: Moments, elbow: number[], knee: number[], metrics: Metric[], focus: Metric[],
 *   warnings: string[], view: number }} Result */
/** A saved shot: graded readings by rule. @typedef {{ at: number, v: Partial<Record<RuleId, number>> }} Shot */
/** One metric across saved shots: pts = [shot index, value]. @typedef {{ metric: Metric, pts: [number, number][], n: number,
 *   mean: number, sd: number, hits: number }} Trend */

export {};
