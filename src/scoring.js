// @ts-check
// Grading: each reading against its rule, with a margin widened by how much of the movement runs along the camera's
// depth axis; then ranking, so "Fix these first" shows root causes, not their knock-ons.
import { RULES, LINKS, CONF_MIN, DEPTH_ERR, DEPTH_MAX, WEIGHT_CAP } from './rules.js';

/** @typedef {import('./contracts.js').Metric} Metric */

/**
 * @param {Record<import('./contracts.js').RuleId, import('./contracts.js').Measurement>} ms
 * @param {number} view camera angle in degrees (90 = side-on, 0 = facing the camera)
 * @param {import('./contracts.js').Hand} hand
 * @returns {Metric[]} in RULES order
 */
export function grade(ms, view, hand) {
  const vr = (view * Math.PI) / 180;
  const depth = { sag: Math.cos(vr), front: Math.sin(vr) }; // share of each movement plane that runs along depth
  return RULES.map(({ drill, ...rule }) => {
    const m = ms[rule.id], d = rule.plane ? depth[rule.plane] : 0;
    const fmt = (/** @type {number} */ x) => (rule.unit === ' s' ? x.toFixed(2) : Math.round(x)) + rule.unit;
    const margin = rule.u + DEPTH_ERR * d;
    const r = { ...rule, ...m, conf: Math.round(100 * (d > DEPTH_MAX ? 0 : m.conf)) / 100, fmt, shown: rule.show(m.v), margin: `±${fmt(margin)}` };
    if (isNaN(m.v)) return { ...r, status: 'na', shown: '—', tip: m.nograde || rule.na || `Couldn't see your ${rule.part} clearly. Keep your whole body in frame.` };
    if (d > DEPTH_MAX) return { ...r, status: 'skip', tip: rule.plane === 'front'
      ? "Not graded: from side-on the camera can't see your elbow drift sideways. Film from 45° in front of your shooting hand."
      : 'Not graded: facing the camera, this movement runs straight at the lens. Film side-on or from 45°.' };
    if (r.conf < CONF_MIN) return { ...r, status: 'skip', tip: m.nograde || `Not graded: your ${rule.part} was hidden or blurry around this moment. Film from your ${hand}-hand side with your whole body in frame.` };
    const off = m.v > rule.hi ? m.v - rule.hi : m.v < rule.lo ? rule.lo - m.v : 0;
    if (!off) return { ...r, status: 'ok', tip: rule.good };
    /** @type {import('./contracts.js').Side} */
    const side = m.v > rule.hi ? 'high' : 'low', gap = `${fmt(off)} outside the range`;
    // just outside the range but inside the margin: could be the camera, so it never reaches "Fix these first"
    if (off <= margin) return { ...r, status: 'close', gap, tip: `Borderline: just outside the range, but within this clip's ${r.margin} margin of error, so it isn't counted. ${
      rule.plane === 'front' ? 'Film more from the front' : rule.plane ? `Film side-on from your ${hand}-hand side` : 'Film another shot'} to settle it.` };
    // weight = impact × how many margins outside the range
    // a rule only misses on a side it has a tip for (lean is an acos, extension can't pass 180°, …)
    return { ...r, status: 'fix', side, gap, weight: rule.impact * Math.min(WEIGHT_CAP, off / margin), tip: /** @type {string} */ (rule[side]),
      drill: typeof drill === 'string' ? drill : drill[side] };
  });
}

/**
 * Marks knock-ons (cause, tip prefix) and returns the root causes, the one carrying the most weight first.
 * Mutates the fix metrics it's given: call it once per grade().
 * @param {Metric[]} metrics
 * @returns {Metric[]}
 */
export function rank(metrics) {
  const fixes = metrics.filter(m => m.status === 'fix'), by = Object.fromEntries(fixes.map(m => [m.id, m]));
  /** @param {Metric} m */
  const causeOf = m => LINKS.find(([c, cs, s, ss]) => s === m.id && (!ss || ss === m.side) && by[c]?.side === cs)?.[0];
  // a knock-on whose cause is also off points at that cause's root; only roots go in "Fix these first"
  for (const m of fixes) {
    for (let c = causeOf(m); c; c = causeOf(by[c])) m.cause = c;
    if (m.cause) m.tip = `Likely a knock-on from your ${by[m.cause].name.toLowerCase()}: fix that first. ${m.tip}`;
  }
  // each root counts the knock-ons it explains, so a cause outranks its symptoms and lone small misses
  const focus = fixes.filter(m => !m.cause);
  for (const m of focus) {
    const also = fixes.filter(s => s.cause === m.id);
    Object.assign(m, { also: also.map(s => s.id), load: also.reduce((a, s) => a + (s.weight ?? 0), m.weight ?? 0) });
  }
  return focus.sort((a, b) => (b.load ?? 0) - (a.load ?? 0));
}

/** @param {Metric[]} metrics @returns {import('./contracts.js').Summary} */
export function summary(metrics) {
  const n = (/** @type {string[]} */ ...st) => metrics.filter(m => st.includes(m.status)).length;
  return { graded: n('ok', 'fix'), onTarget: n('ok'), borderline: n('close'), notGraded: n('skip', 'na'), total: metrics.length };
}
