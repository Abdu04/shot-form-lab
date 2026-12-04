// @ts-check
// Report rendering: results in, HTML / text out. Pure functions, so the page only decides where each piece goes.

/** @typedef {import('./contracts.js').Metric} Metric */
/** @typedef {import('./contracts.js').Trend} Trend */

export const MARK = { ok: 'M5 17l7 8L28 6', fix: 'M17 4c8 0 12 6 11 12s-6 12-13 11S3 21 4 14 11 3 20 5', na: 'M7 16h18', skip: 'M7 16h18', close: 'M5 18c4-6 8-6 11-1s7 5 11-1' };
export const CHIP = { ok: 'On target', fix: 'Work on this', close: 'Borderline', skip: 'Not graded', na: 'Not measured' };
export const TREND_PAD_MIN = { '°': 5, ' s': 0.05 }; // smallest sparkline padding per unit, so a steady metric isn't a flat line at the edge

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

/**
 * "Fix these first": roots only, biggest first; the top two get the why and a drill like a coach would give.
 * @param {Metric[]} focus from rank()
 * @param {Metric[]} metrics all of this shot's, to name the knock-ons
 * @returns {string} <li> items
 */
export function renderFocus(focus, metrics) {
  const name = Object.fromEntries(metrics.map(m => [m.id, m.name]));
  return (focus.length
    ? focus.slice(0, 3).map((m, i) => `<li style="--i:${i}"><b>${m.name}.</b> <small>${m.gap}</small> ${m.tip}${
      i < 2 ? `<span class="more"><b>Why it matters:</b> ${m.why}</span><span class="more"><b>Drill:</b> ${m.drill}</span>` : ''}${
      m.also?.length ? `<span class="more">Fixing this should also help your ${m.also.map(id => name[id].toLowerCase()).join(' and ')}.</span>` : ''}</li>`)
    : ['<li>Nothing major stands out. Film five more shots and check you repeat this every time.</li>']).join('');
}

/** "Every measurement". @param {Metric[]} metrics @returns {string} */
export function renderRows(metrics) {
  return metrics.map((m, i) => {
    const st = m.status;
    return `<div class="row ${st}" style="--i:${i}">
      <div><b>${m.name}</b><div><span class="val">${m.shown}</span> <small>pro range ${m.target}</small></div>
      ${m.gap ? `<small class="cf gap">${m.gap}</small>` : ''}${st === 'na' ? '' : `<small class="cf">confidence ${Math.round(m.conf * 100)}% · margin ${m.margin}</small>`}</div>
      <span class="chip"><svg class="mk" viewBox="0 0 32 32" aria-hidden="true"><path pathLength="1" d="${MARK[st]}"/></svg>${CHIP[st]}</span>
      <p>${m.tip}</p>${m.frame >= 0 ? `<button data-f="${m.frame}">Show this moment</button>` : ''}</div>`;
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

/** @param {Trend[]} trends @param {number} total saved shots, for the x axis @returns {string} */
export function renderTrends(trends, total) {
  return trends.map(t => `<div class="trend"><div><b>${t.metric.name}</b><small>average ${t.metric.show(t.mean)}${
    t.n > 1 ? ` · spread ±${t.metric.fmt(t.sd)}` : ''} · ${t.hits} of ${t.n} in the pro range</small></div>${sparkline(t, total)}</div>`).join('');
}

/**
 * One small line per metric: grey line, pro range shaded, latest shot blue (in range) or red (out).
 * @param {Trend} t @param {number} total @returns {string} SVG
 */
export function sparkline(t, total) {
  const { metric: m, pts } = t, vs = pts.map(p => p[1]);
  const near = Math.min(m.hi, Math.max(m.lo, t.mean)); // nearest point of the range, so a miss shows how far off it is
  const pad = Math.max((Math.max(...vs, near) - Math.min(...vs, near)) * 0.15, TREND_PAD_MIN[m.unit]);
  const y0 = Math.min(...vs, near) - pad, y1 = Math.max(...vs, near) + pad;
  const X = (/** @type {number} */ i) => (total > 1 ? 6 + (i / (total - 1)) * 108 : 60), Y = (/** @type {number} */ v) => 36 - ((v - y0) / (y1 - y0)) * 32;
  const top = Y(Math.min(m.hi, y1)), bottom = Y(Math.max(m.lo, y0));
  return `<svg class="spark" viewBox="0 0 120 40" role="img" aria-label="${m.name}, oldest to newest: ${vs.map(m.show).join(', ')}">
      <rect x="0" y="${top}" width="120" height="${Math.max(0, bottom - top)}" fill="rgba(31,79,209,.12)"/>
      <polyline points="${pts.map(([i, v]) => `${X(i)},${Y(v)}`).join(' ')}" fill="none" stroke="#9aa3ad" stroke-width="2" stroke-linejoin="round"/>
      ${pts.map(([i, v], k) => `<circle cx="${X(i)}" cy="${Y(v)}" r="4" stroke="#fff" stroke-width="1.5" fill="${
        k < pts.length - 1 ? '#9aa3ad' : v >= m.lo && v <= m.hi ? '#1f4fd1' : '#d62828'}"><title>Shot ${i + 1}: ${m.show(v)}</title></circle>`).join('')}</svg>`;
}
