// @ts-check
// Report rendering: results in, HTML / text out. Pure functions, so the page only decides where each piece goes.

/** @typedef {import('./contracts.js').Metric} Metric */
/** @typedef {import('./contracts.js').Trend} Trend */

export const CHIP = { ok: 'On target', fix: 'Work on this', close: 'Borderline', skip: 'Not graded', na: 'Not measured' };
export const TREND_PAD_MIN = { '°': 5, ' s': 0.05 }; // smallest sparkline padding per unit, so a steady metric isn't a flat line at the edge
/** Colours for SVG marks; the same values as the page's CSS tokens. */
export const INK = { ok: '#10B981', off: '#EF4444', steel: '#94A3B8', panel: '#131822', grid: '#2E374C', elbow: '#D97706', knee: '#3B82F6' };
/** Each range bar's span: wide enough that the pro band sits inside it with room to show a miss on either side. */
export const BAR_SCALE = /** @type {Record<import('./contracts.js').RuleId, [number, number]>} */ ({
  knee: [60, 180], setElbow: [30, 150], alignment: [-45, 45], extension: [110, 180], releaseHeight: [80, 180],
  wristSnap: [0, 120], hold: [0, 1], guideHand: [0, 120], timing: [-0.3, 0.3], lean: [0, 40] });
/** The timeline's y axis in degrees: from a deep knee bend to a straight arm. */
export const TIMELINE_DEG = [40, 185];
/** The phase buttons' keys, in shot order, with their names. */
export const PHASES = /** @type {const} */ ([['dip', 'Dip'], ['set', 'Set point'], ['release', 'Release'], ['snap', 'Follow-through']]);

/**
 * The notes above the score, in order: warnings, camera angle, borderline count, not-graded count, skipped frames.
 * @param {Extract<import('./contracts.js').Result, { warnings: string[] }>} r
 * @param {import('./contracts.js').Summary} sum
 * @param {number} missedSeeks
 * @returns {string[]}
 */
export function reportNotes(r, sum, missedSeeks) {
  const { borderline: close, notGraded: skipped } = sum, missed = missedSeeks;
  return [...r.warnings,
    ...(isNaN(r.view) ? [] : [`Camera angle: about ${r.view}° (90° is side-on, 0° is facing the camera).`]),
    ...(close ? [`${close} measurement${close > 1 ? 's are' : ' is'} borderline: inside this camera angle's margin of error, so not counted.`] : []),
    ...(skipped ? [`${skipped} of ${sum.total} measurements weren't graded because they couldn't be read reliably in this clip, so they don't count toward your fixes.`] : []),
    ...(missed ? [missedNote(missed)] : [])];
}

/** @param {number} n video frames whose seek timed out (n > 0) */
export const missedNote = n => `${n} video frame${n > 1 ? 's' : ''} couldn't be read in time and ${n > 1 ? 'were' : 'was'} skipped.`;

const showMoment = (/** @type {number} */ f) => (f >= 0 ? `<button class="btn" data-f="${f}">Show this moment</button>` : '');

/**
 * "Fix these first": roots only, biggest first; the top two get the why and a drill like a coach would give.
 * @param {Metric[]} focus from rank()
 * @param {Metric[]} metrics all of this shot's, to name the knock-ons
 * @returns {string} <li> items
 */
export function renderFocus(focus, metrics) {
  const name = Object.fromEntries(metrics.map(m => [m.id, m.name]));
  if (!focus.length) return '<li class="fx none">Nothing major stands out. Film five more shots and check you repeat this every time.</li>';
  return focus.slice(0, 3).map((m, i) => `<li class="fx" style="--i:${i}">
      <div class="fx-head"><b>${m.name}</b><span class="gap">${m.gap}</span></div>
      <p>${m.tip}</p>${i < 2 ? `<p class="more"><b>Why it matters:</b> ${m.why}</p><p class="more"><b>Drill:</b> ${m.drill}</p>` : ''}${
      m.also?.length ? `<p class="also">Fixing this should also help your ${m.also.map(id => name[id].toLowerCase()).join(' and ')}.</p>` : ''}
      ${showMoment(m.frame)}</li>`).join('');
}

/** "61° of flex" → ["61°", "of flex"], so the number can be set large and the words small. @param {string} shown */
export const splitShown = shown => {
  const m = /^(-?[\d.]+(?:°| s))\s*(.*)$/.exec(shown);
  return m ? [m[1], m[2]] : [shown, ''];
};

/**
 * A reading against its pro range: the band, its margin of error either side (where a miss counts as borderline),
 * the band's edges labelled, and a tick for the reading. Decorative: the row's text carries the same facts.
 * @param {Metric} m @returns {string}
 */
export function rangeBar(m) {
  const [min, max] = BAR_SCALE[m.id], span = max - min;
  const pct = (/** @type {number} */ v) => +((Math.min(1, Math.max(0, (v - min) / span))) * 100).toFixed(1);
  const zone = (/** @type {number} */ a, /** @type {number} */ b, /** @type {string} */ cls) =>
    `<i class="${cls}" style="left:${pct(a)}%;width:${(pct(b) - pct(a)).toFixed(1)}%"></i>`;
  const inside = (/** @type {number} */ v) => v > min && v < max;
  const mg = parseFloat(m.margin.slice(1)); // formatted by grade() as "±12°" or "±0.07 s"
  const past = m.v < min ? ' past lo' : m.v > max ? ' past hi' : '';
  return `<span class="bar" aria-hidden="true">${inside(m.lo) ? zone(m.lo - mg, m.lo, 'mz') : ''}${inside(m.hi) ? zone(m.hi, m.hi + mg, 'mz') : ''}${
    zone(Math.max(m.lo, min), Math.min(m.hi, max), 'band')}${isNaN(m.v) ? '' : `<i class="mk${past}" style="left:${pct(m.v)}%"></i>`}${
    [m.lo, m.hi].filter(inside).map(v => `<b class="edge" style="left:${pct(v)}%">${m.fmt(v).replace('-', '−')}</b>`).join('')}</span>`;
}

/** "Every measurement": one expandable row each. @param {Metric[]} metrics @returns {string} */
export function renderRows(metrics) {
  return metrics.map((m, i) => {
    const st = m.status, [num, words] = splitShown(m.shown);
    return `<details class="m ${st}" style="--i:${i}"><summary>
      <span class="m-name">${m.name}</span><span class="st"><i></i>${CHIP[st]}</span>
      <span class="m-val">${num}${words ? `<small>${words}</small>` : ''}<span class="sr">, pro range ${m.target}</span></span>${rangeBar(m)}</summary>
      <div class="m-more"><p>${m.tip}</p><dl><div><dt>Pro range</dt><dd>${m.target}</dd></div>${
        m.gap ? `<div><dt>Distance</dt><dd class="gap">${m.gap}</dd></div>` : ''}${
        st === 'na' ? '' : `<div><dt>Confidence</dt><dd>${Math.round(m.conf * 100)}%</dd></div><div><dt>Margin</dt><dd>${m.margin}</dd></div>`}</dl>
      ${showMoment(m.frame)}</div></details>`;
  }).join('');
}

/**
 * @param {number} count saved shots @param {string} [saveError] replaces the note when this shot couldn't be saved
 * @param {number} [dropped] old shots removed to make room for this one
 */
export function historyNote(count, saveError, dropped = 0) {
  if (saveError) return saveError;
  if (dropped) return `${count} shot${count > 1 ? 's' : ''} saved on this device. Storage was nearly full, so the ${dropped} oldest were removed.`;
  return count > 1
    ? `${count} shots saved on this device. Each new clip adds one; clear them to start a new session.`
    : 'Analyze a few more shots to see your averages, spread and trends here. Shots are saved on this device only.';
}

/** @param {Trend[]} trends @param {number} total saved shots, for the x axis @returns {string} a table */
export function renderTrends(trends, total) {
  return `<table class="tt"><thead><tr><th scope="col">Measurement</th><th scope="col">Average</th><th scope="col" class="sd">Spread</th>
    <th scope="col">In range</th><th scope="col"><span class="sr">Each shot, oldest to newest</span></th></tr></thead><tbody>${
    trends.map(t => `<tr><th scope="row">${t.metric.name}</th><td>${t.metric.show(t.mean)}</td><td class="sd">${
      t.n > 1 ? `±${t.metric.fmt(t.sd)}` : '—'}</td><td>${t.hits} of ${t.n}</td><td>${sparkline(t, total)}</td></tr>`).join('')}</tbody></table>`;
}

/**
 * One small line per metric: steel line, pro range shaded, latest shot green (in range) or red (out).
 * @param {Trend} t @param {number} total @returns {string} SVG
 */
export function sparkline(t, total) {
  const { metric: m, pts } = t, vs = pts.map(p => p[1]);
  const near = Math.min(m.hi, Math.max(m.lo, t.mean)); // nearest point of the range, so a miss shows how far off it is
  const pad = Math.max((Math.max(...vs, near) - Math.min(...vs, near)) * 0.15, TREND_PAD_MIN[m.unit]);
  const y0 = Math.min(...vs, near) - pad, y1 = Math.max(...vs, near) + pad;
  const X = (/** @type {number} */ i) => (total > 1 ? 6 + (i / (total - 1)) * 108 : 60), Y = (/** @type {number} */ v) => 36 - ((v - y0) / (y1 - y0)) * 32;
  const top = Y(Math.min(m.hi, y1)), bottom = Y(Math.max(m.lo, y0)), last = pts.length - 1;
  return `<svg class="spark" viewBox="0 0 120 40" role="img" aria-label="${m.name}, oldest to newest: ${vs.map(m.show).join(', ')}">
      <rect x="0" y="${top}" width="120" height="${Math.max(0, bottom - top)}" fill="${INK.ok}" fill-opacity=".12"/>
      <polyline points="${pts.map(([i, v]) => `${X(i)},${Y(v)}`).join(' ')}" fill="none" stroke="${INK.steel}" stroke-width="1.5" stroke-linejoin="round"/>
      ${pts.map(([i, v], k) => `<circle cx="${X(i)}" cy="${Y(v)}" r="${k < last ? 2.5 : 4}" stroke="${INK.panel}" stroke-width="${k < last ? 1.5 : 2}" fill="${
        k < last ? INK.steel : v >= m.lo && v <= m.hi ? INK.ok : INK.off}"><title>Shot ${i + 1}: ${m.show(v)}</title></circle>`).join('')}</svg>`;
}

/**
 * The scrubber's plot: shooting-elbow and knee angle across the clip, a 90° reference line, and one keyframe marker per
 * phase found (data-k, so the page lights up the one you're on). x runs 0–1000 over the clip; the page lays its playhead on top.
 * @param {{ elbow: number[], knee: number[], moments: import('./contracts.js').Moments }} r
 * @param {number} n frames in the clip
 * @returns {string}
 */
export function renderTimeline({ elbow, knee, moments }, n) {
  const [d0, d1] = TIMELINE_DEG;
  const X = (/** @type {number} */ i) => (n > 1 ? (i / (n - 1)) * 1000 : 500);
  const Y = (/** @type {number} */ v) => 4 + (1 - (Math.min(d1, Math.max(d0, v)) - d0) / (d1 - d0)) * 92;
  // a gap where the joint wasn't seen starts a new segment instead of bridging it
  const path = (/** @type {number[]} */ vs) => vs.map((v, i) => (isNaN(v) ? '' : `${isNaN(vs[i - 1]) ? 'M' : 'L'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`)).join('');
  const y90 = Y(90).toFixed(1);
  return `<svg class="tl-plot" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2="1000" y1="${y90}" y2="${y90}" stroke="${INK.grid}"/>
      <path d="${path(knee)}" stroke="${INK.knee}"/><path d="${path(elbow)}" stroke="${INK.elbow}"/></svg>
    <span class="tl-tick" style="top:${y90}%">90°</span>${
    PHASES.filter(([k]) => moments[k] >= 0) // a phase that wasn't found (no dip in a close-up) gets no marker
      .map(([k]) => `<i class="kf" data-k="${k}" style="left:${(X(moments[k]) / 10).toFixed(2)}%"></i>`).join('')}`;
}
