// @ts-check
// Page wiring: DOM state and events. Analysis, storage and rendering live in the modules imported below.
import { analyze } from './analyze.js';
import { loadLandmarker, openVideo, seek, readFrames, STEP, MAX_SECONDS } from './pose.js';
import { loadShots, saveShot, clearShots, trends } from './history.js';
import { summary } from './scoring.js';
import { reportNotes, renderFocus, renderRows, historyNote, renderTrends, missedNote, renderTimeline } from './report.js';
import { drawPose } from './overlay.js';

/** @typedef {'dip' | 'set' | 'release' | 'snap'} Key the phase buttons' data-k values */
// shortcut: DOM lookups are untyped (ids are fixed in index.html); type them if the markup starts changing often
const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const vid = $('vid'), cv = $('cv'), ctx = cv.getContext('2d'), file = $('file'), scrub = $('scrub'), prog = $('prog');
const MB = 1048576;
const PLAYHEAD_HALF = 7; // px: the playhead's half-width; the timeline plot is inset by this so frames line up with it
/** @type {Awaited<ReturnType<typeof loadLandmarker>>['landmarker'] | undefined} */
let pose;
/** @type {import('./contracts.js').Frame[]} */
let frames = [];
/** @type {Extract<import('./contracts.js').Result, { metrics: unknown }> | null} the last successful analysis */
let res = null;
/** @type {import('./contracts.js').Hand} */
let hand = 'right';
let clock = 0, busy = true, clipAt = 0, missed = 0;

const deg = (/** @type {number | undefined} */ v) => (v === undefined || isNaN(v) ? '—' : `${Math.round(v)}°`);
const say = (/** @type {string} */ msg, /** @type {number | null} */ p = null) => { $('status').textContent = msg; prog.hidden = p == null; if (p != null) prog.value = p; };
const lock = (/** @type {boolean} */ on) => { busy = on; file.disabled = on; $('pickBtn').classList.toggle('off', on); };
try { const h = localStorage.getItem('hand'); if (h === 'left' || h === 'right') hand = h; } catch {}
/** @type {HTMLInputElement} */ (document.querySelector(`input[name=hand][value=${hand}]`)).checked = true;

const draw = (/** @type {number} */ i) => drawPose(ctx, frames[i], { hand, skeleton: $('skel').checked, angles: $('angles').checked, elbow: res?.elbow[i], knee: res?.knee[i] });

/** @param {number} i */
async function go(i) {
  if (!frames[i] || busy) return;
  scrub.value = i;
  /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-k]')).forEach(b => b.classList.toggle('on', res?.moments[/** @type {Key} */ (b.dataset.k)] === i));
  $('atFrame').textContent = `${i + 1}/${frames.length}`;
  $('atTime').textContent = `${frames[i].t.toFixed(2)} s`;
  $('atElbow').textContent = deg(res?.elbow[i]);
  $('atKnee').textContent = deg(res?.knee[i]);
  $('atPhase').textContent = document.querySelector('.keys .on')?.textContent ?? '';
  await seek(vid, frames[i].t);
  if (+scrub.value === i) draw(i);
}

const step = (/** @type {number} */ d) => go(Math.min(frames.length - 1, Math.max(0, +scrub.value + d)));

// Chrome throws on merely reading window.localStorage when site data is blocked; history.js then reports the failed save
const store = (() => { try { return localStorage; } catch { const no = () => { throw new Error('storage blocked'); }; return { getItem: () => null, setItem: no, removeItem: no }; } })();
/** @param {NonNullable<typeof res>} r @param {string} [error] */
function history(r, error = '') {
  const shots = loadShots(store), many = shots.length > 1;
  $('histNote').textContent = historyNote(shots.length, error);
  $('trend').innerHTML = many ? renderTrends(trends(shots, r.metrics), shots.length) : '';
  $('clear').hidden = !shots.length;
}

/** @param {import('./contracts.js').Result} r */
function show(r) {
  // skipped frames may be why it failed (slow seeks on older phones), so say so here too
  if ('error' in r) { res = null; say(missed ? `${r.error} ${missedNote(missed)}` : r.error); $('report').hidden = $('nav').hidden = true; return; }
  res = r;
  const sum = summary(r.metrics), warn = reportNotes(r, sum, missed);
  $('warn').replaceChildren(...warn.map(text => Object.assign(document.createElement('li'), { textContent: text })));
  $('warn').hidden = !warn.length;
  $('score').innerHTML = `${sum.onTarget}<small>/${sum.graded}</small>`;
  $('tl').innerHTML = renderTimeline(r, frames.length);
  $('guide').open = false; // the report takes the sidebar; the filming tips stay one tap away
  $('top').innerHTML = renderFocus(r.focus, r.metrics);
  $('rows').innerHTML = renderRows(r.metrics);
  const saved = saveShot(store, clipAt, r.metrics);
  history(r, 'error' in saved ? saved.error : '');
  scrub.max = frames.length - 1;
  $('report').hidden = $('nav').hidden = false;
  say('Done. Scrub through the shot or jump to a key moment.');
}

file.onchange = async () => {
  const f = file.files[0];
  file.value = '';
  if (!f || !pose || busy) return;
  lock(true); res = null;
  $('report').hidden = $('nav').hidden = $('tlHover').hidden = true;
  try {
    await openVideo(vid, f);
    $('empty').style.display = 'none';
    $('stage').classList.add('live');
    $('stage').style.setProperty('--ar', vid.videoWidth / vid.videoHeight);
    cv.width = vid.videoWidth; cv.height = vid.videoHeight;
    const end = Math.min(vid.duration, MAX_SECONDS);
    frames = [];
    say(vid.duration > MAX_SECONDS ? `Long clip: reading the first ${MAX_SECONDS} s. Trim to one shot for best results.` : 'Tracking your body…', 0);
    const read = await readFrames(vid, pose, { clock, onFrame: (i, fr) => { frames[i] = fr; draw(i); prog.value = fr.t / end; } });
    ({ frames, clock } = read); missed = read.missedSeeks;
    lock(false);
    clipAt = Date.now();
    show(analyze(frames, hand, STEP));
    if (res) go(res.moments.release);
  } catch (e) {
    lock(false);
    say(e.message || 'Something went wrong reading that video.');
  }
};

/** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('input[name=hand]')).forEach(r => r.onchange = () => {
  hand = /** @type {import('./contracts.js').Hand} */ (r.value);
  try { localStorage.setItem('hand', hand); } catch {}
  if (frames.length && !busy) { show(analyze(frames, hand, STEP)); go(+scrub.value); }
});
scrub.oninput = () => go(+scrub.value);
// hover preview: a hairline and the readings under the pointer, without moving the playhead
scrub.onpointermove = (/** @type {PointerEvent} */ e) => {
  if (!res || busy || e.pointerType === 'touch') return;
  const box = scrub.getBoundingClientRect(), n = frames.length;
  const i = Math.round(Math.min(1, Math.max(0, (e.clientX - box.left - PLAYHEAD_HALF) / (box.width - 2 * PLAYHEAD_HALF))) * (n - 1));
  const x = n > 1 ? (i / (n - 1)) * 100 : 50, tip = $('tlTip');
  $('tlHover').hidden = false;
  $('tlHover').firstElementChild.style.left = `${x}%`;
  tip.innerHTML = `<b>${frames[i].t.toFixed(2)} s</b><span class="key"><b>${deg(res.elbow[i])}</b> elbow</span><span class="key knee"><b>${deg(res.knee[i])}</b> knee</span>`;
  // keep the tip on the side of the hairline with more room
  tip.style.left = x > 55 ? '' : `calc(${x}% + 8px)`;
  tip.style.right = x > 55 ? `calc(${100 - x}% + 8px)` : '';
};
scrub.onpointerleave = () => { $('tlHover').hidden = true; };
document.addEventListener('click', e => {
  const b = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest('[data-k],[data-f],[data-step]'));
  if (!b || !res) return;
  if (b.dataset.step) return step(+b.dataset.step);
  go(b.dataset.k ? res.moments[/** @type {Key} */ (b.dataset.k)] : +(b.dataset.f ?? NaN));
  $('stage').scrollIntoView({ block: 'nearest' });
});

// arrow keys step frames anywhere except form fields (the slider and hand buttons use them already)
document.addEventListener('keydown', e => {
  if (!res || /** @type {Element} */ (e.target).matches?.('input, textarea') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  step(e.key === 'ArrowLeft' ? -1 : 1);
});
for (const t of [$('skel'), $('angles')]) t.onchange = () => { if (frames.length && !busy) draw(+scrub.value); };
$('clear').onclick = () => {
  if (!confirm("Delete all saved shots on this device? This can't be undone.")) return;
  clearShots(store);
  if (res) history(res);
};

loadLandmarker((got, total) => say(got < total ? `Downloading the pose model, ${(got / MB).toFixed(1)} of ${(total / MB).toFixed(1)} MB` : 'Starting the pose engine (14 MB)…', got < total ? got / total : null))
  .then(({ landmarker, delegate }) => {
    pose = landmarker; lock(false);
    say(delegate === 'CPU' ? 'Ready. Record or choose a video of one shot. (No graphics acceleration on this device, so tracking is slower.)' : 'Ready. Record or choose a video of one shot.');
  }, e => say(`Couldn't load the pose model: ${e.message}. Reload to try again.`));
