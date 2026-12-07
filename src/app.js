// @ts-check
// Page wiring: DOM state and events. Analysis, storage and rendering live in the modules imported below.
// One clip at a time: choosing another while one is read cancels it, waits for it to let go of the video, then starts
// the new one. A clip that fails is released and the page goes back to its empty state, so nothing stale lingers.
import { analyze } from './analyze.js';
import { loadLandmarker, openVideo, releaseVideo, seek, readFrames, clock, fitWithin, frameGrabber, visibleGate, isAbort, ClipError,
  TrackingError, STEP, MAX_SECONDS, FRAME_MAX_SIDE, frameCount } from './pose.js';
import { loadShots, saveShot, removeShot, clearShots, trends, backupJson, restoreShots, BACKUP_ERROR, BACKUP_MAX_BYTES } from './history.js';
import { iosSafari, persistOnce } from './device.js';
import { summary } from './scoring.js';
import { crowdNote, SAMPLE_NOTE, reportNotes, renderFocus, renderRows, historyNote, renderTrends, missedNote, renderTimeline, PHASES, TRENDS_EMPTY, shotSummary,
  shotsCsv, INK } from './report.js';
import { drawPose } from './overlay.js';
import { link, choose, follow, personAt, boxesAt } from './target.js';

/** @typedef {'dip' | 'set' | 'release' | 'snap'} Key the phase buttons' data-k values */
/** @typedef {Awaited<ReturnType<typeof loadLandmarker>>['landmarker']} Landmarker */
// shortcut: DOM lookups are untyped (ids are fixed in index.html); type them if the markup starts changing often
const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const vid = $('vid'), cv = $('cv'), file = $('file'), scrub = $('scrub');
/** @type {CanvasRenderingContext2D | null} null if the browser is out of canvas memory: no overlay, analysis still runs */
const ctx = cv.getContext('2d');
const MB = 1048576;
const PLAYHEAD_HALF = 7; // px: the playhead's half-width; the timeline plot is inset by this so frames line up with it
// made once for the page's life and shared by every clip: the landmarker's clock, the frame canvas, the visibility listener
const tick = clock(), grab = frameGrabber(document.createElement('canvas')), ready = visibleGate(document);
/** @type {Landmarker | undefined} */
let pose;
/** @type {import('./contracts.js').Frame[]} the tracked player's poses, one per frame: what's analysed and drawn */
let frames = [];
/** @type {import('./contracts.js').RawFrame[]} everyone found in each frame, kept so the player can be changed */
let raw = [];
/** @type {import('./target.js').Linked | null} everyone, linked into tracks across the clip */
let crowd = null;
/** @type {import('./target.js').Selection | null} who's tracked, and why */
let sel = null;
let picking = false;
// ?debug in the address: every tracked person boxed with their track number and score, and the scores in the console
const debug = new URLSearchParams(location.search).has('debug');
/** @type {Extract<import('./contracts.js').Result, { metrics: unknown }> | null} the last successful analysis */
let res = null;
/** @type {import('./contracts.js').Hand} the shooter's setting, kept in localStorage */
let hand = 'right';
/** the clip on screen is the sample shot: always right-handed, never saved */
let sample = false;
/** the hand the clip on screen is analysed with */
const shooter = () => (sample ? 'right' : hand);
let busy = false, clipAt = 0, missed = 0;
/** false once the shooter leaves this clip out of their trends, so re-grading it (switching hands) doesn't put it back */
let counted = true;
/** the clip being read (aborted when another is chosen), and the chain that runs clips one after another */
let current = new AbortController(), queue = Promise.resolve();

const deg = (/** @type {number | undefined} */ v) => (v === undefined || isNaN(v) ? '—' : `${Math.round(v)}°`);

// The deck's status: what's happening, a live detail, and a bar. The bar only ever shows real progress (bytes of the
// model, frames of the clip); a step with nothing to count gets a slow sweep instead of a made-up number.
const box = $('proc'), bar = $('prog');
let lastP = 0;
/**
 * @param {string} label what's happening; announced to screen readers, so it changes once per step, not per frame
 * @param {{ detail?: string, p?: number | 'busy' | null, tone?: '' | 'err' | 'done' }} [o] detail: the live count or the
 *   fix; p: progress 0–1, 'busy' when there's nothing to count, null for no bar
 */
function say(label, { detail = '', p = null, tone = '' } = {}) {
  if ($('status').textContent !== label) $('status').textContent = label;
  $('stDetail').textContent = detail;
  box.classList.toggle('err', tone === 'err');
  box.classList.toggle('done', tone === 'done');
  bar.hidden = p === null;
  bar.classList.toggle('busy', p === 'busy');
  if (typeof p === 'number') {
    bar.classList.toggle('jump', p < lastP); // a new step starts from empty at once rather than sliding back
    bar.style.setProperty('--p', p);
    bar.setAttribute('aria-valuenow', Math.round(p * 100));
    bar.setAttribute('aria-valuetext', detail);
    lastP = p;
  } else {
    bar.classList.add('jump'); bar.style.setProperty('--p', 0); lastP = 0;
    bar.removeAttribute('aria-valuenow'); bar.removeAttribute('aria-valuetext');
  }
}
/** Briefly swaps a button's label (Copied, Saved) and says it to screen readers. @param {HTMLElement} b @param {string} text */
function flash(b, text) {
  const l = /** @type {HTMLElement} */ (b.querySelector('.lbl')), was = b.dataset.label ?? l.textContent ?? '';
  b.dataset.label = was; l.textContent = text; $('announce').textContent = text;
  clearTimeout(Number(b.dataset.t)); b.dataset.t = String(setTimeout(() => { l.textContent = was; }, 1600));
}
try { const h = localStorage.getItem('hand'); if (h === 'left' || h === 'right') hand = h; } catch {}
/** @type {HTMLInputElement} */ (document.querySelector(`input[name=hand][value=${hand}]`)).checked = true;

/** The phase frame i is, if it's one of the four. @param {number} i */
const phaseAt = i => PHASES.find(([k]) => res?.moments[k] === i)?.[1];
/** Canvas pixels per CSS pixel at the size the clip is shown (letterboxed like the video), so the overlay's lines and
 * labels come out the same size on screen whatever the clip's resolution or the window's size. */
const unit = () => { const s = Math.min(cv.clientWidth / cv.width, cv.clientHeight / cv.height); return s > 0 ? 1 / s : 1; };
/** what the overlay shows at frame i, as the toggles say @param {number} i */
const showing = i => ({ hand: shooter(), skeleton: $('skel').checked, angles: $('angles').checked, elbow: res?.elbow[i], knee: res?.knee[i], phase: phaseAt(i) });
/** @param {import('./contracts.js').Frame | undefined} f @param {number} i */
const draw = (f, i) => ctx && drawPose(ctx, f, { ...showing(i), unit: unit() });
const redraw = () => { if (frames.length && !busy) draw(frames[+scrub.value], +scrub.value); };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** @param {number} i */
function label(i) {
  /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-k]')).forEach(b => b.classList.toggle('on', res?.moments[/** @type {Key} */ (b.dataset.k)] === i));
  $('atFrame').textContent = `${i + 1}/${frames.length}`;
  $('atTime').textContent = `${frames[i].t.toFixed(2)} s`;
  $('atElbow').textContent = deg(res?.elbow[i]);
  $('atKnee').textContent = deg(res?.knee[i]);
  $('atPhase').textContent = document.querySelector('.keys .on')?.textContent ?? '';
  boxes();
}

// Scrubbing asks for frames faster than a video can seek: one seek runs at a time, always toward the latest frame asked
// for, so dragging the slider never piles up seeks for the decoder to work through.
let want = -1, seeking = false;
/** @param {number} i */
async function go(i) {
  if (!frames[i] || busy) return;
  want = i; scrub.value = i; label(i);
  if (seeking) return;
  seeking = true;
  try {
    while (want >= 0 && !busy) {
      const target = want, clip = clipAt;
      await seek(vid, frames[target].t);
      if (clip !== clipAt) continue; // another clip came in meanwhile: want is now its frame, or -1
      if (want === target) { want = -1; draw(frames[target], target); }
    }
  } finally { seeking = false; }
}

/** @param {number} d frames to move @returns {boolean} false at either end, where there is nothing to step to */
function step(d) {
  const i = Math.min(frames.length - 1, Math.max(0, +scrub.value + d));
  if (busy || i === +scrub.value) return false;
  go(i);
  return true;
}

// Chrome throws on merely reading window.localStorage when site data is blocked; history.js then reports the failed save
const store = (() => { try { return localStorage; } catch { const no = () => { throw new Error('storage blocked'); }; return { getItem: () => null, setItem: no, removeItem: no }; } })();
// Safari on iPhone/iPad can clear a site's storage after 7 days away; on the Home Screen it doesn't. Tell those visitors once.
const ios = iosSafari({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints,
  standalone: /** @type {any} */ (navigator).standalone === true || matchMedia('(display-mode: standalone)').matches });
const TIP_DONE = 'shotFormLab.homeTipDone'; // localStorage is shared by every page on this origin, so the key says whose it is
const tipDone = () => { try { return store.getItem(TIP_DONE) === '1'; } catch { return false; } };
let persistAsked = false;

/** @param {NonNullable<typeof res>} r @param {string} [error] @param {number} [dropped] */
function history(r, error = '', dropped = 0) {
  const shots = loadShots(store), here = shots.some(s => s.at === clipAt);
  // once someone is tracking trends (a second saved shot), ask the browser not to clear storage under pressure
  if (shots.length > 1 && !persistAsked) { persistAsked = true; persistOnce(navigator.storage); }
  $('histNote').textContent = historyNote(shots.length, here, error, dropped, sample);
  $('trend').innerHTML = shots.length > 1 ? renderTrends(trends(shots, r.metrics), shots.length) : TRENDS_EMPTY;
  $('keep').hidden = !!error || sample;
  $('keep').textContent = here ? 'Leave this shot out' : 'Count this shot';
  // with nothing saved there's nothing to back up, export or clear, but a backup can still be restored
  for (const id of ['backup', 'exportCsv', 'clear']) $(id).hidden = !shots.length;
  $('histActs').hidden = false;
  $('homeTip').hidden = !(ios && shots.length && !tipDone());
  $('restoreLand').hidden = shots.length > 0;
  $('confirm').hidden = true;
}

/** analyze() throws only on a bug: keep the page usable and the cause in the console. @returns {import('./contracts.js').Result} */
function grade() {
  try { return analyze(frames, shooter(), STEP); } catch (e) {
    console.error(e);
    return { error: 'Something unexpected stopped the analysis. Try another clip, or reload the page.' };
  }
}

/** @param {import('./contracts.js').Result} r */
function show(r) {
  // skipped frames may be why it failed (slow seeks on older phones), so say so here too
  $('pending').hidden = true;
  if ('error' in r) {
    res = null; $('report').hidden = true;
    // several players and none of them analysable: keep the frames and the scrubber so the shooter can be picked by hand
    const pickable = !!sel && sel.players > 1 && frames.length > 0;
    $('nav').hidden = $('switchPlayer').hidden = !pickable;
    if (pickable) {
      $('tl').innerHTML = '';
      /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-k]')).forEach(b => { b.disabled = true; });
      scrub.max = frames.length - 1;
    }
    const crowded = pickable ? ` ${sel?.players} players were in view: use Change player to pick the shooter.` : '';
    say("Couldn't analyze this shot", { detail: `${r.error}${crowded}${missed ? ` ${missedNote(missed)}` : ''}`, tone: 'err' });
    $('guide').open = true; // most failures are about filming: put the tips in view
    return;
  }
  res = r;
  const sum = summary(r.metrics), warn = [...(sample ? [SAMPLE_NOTE] : []), ...crowdNote(sel), ...reportNotes(r, sum, missed)];
  $('warn').replaceChildren(...warn.map(text => Object.assign(document.createElement('li'), { textContent: text })));
  $('warn').hidden = !warn.length;
  $('score').innerHTML = `${sum.onTarget}<small>/${sum.graded}</small>`;
  $('tl').innerHTML = renderTimeline(r, frames.length);
  $('guide').open = false; // the report takes the sidebar; the filming tips stay one tap away
  $('topHead').textContent = ['What to fix', 'Fix this first'][r.focus.length] ?? 'Fix these first';
  $('top').innerHTML = renderFocus(r.focus, r.metrics);
  $('rows').innerHTML = renderRows(r.metrics);
  // a moment that wasn't found (no dip in an upper-body close-up) has nothing to jump to
  /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-k]')).forEach(b => { b.disabled = !(r.moments[/** @type {Key} */ (b.dataset.k)] >= 0); });
  const saved = counted && !sample ? saveShot(store, clipAt, r.metrics) : { ok: true, dropped: 0 };
  history(r, 'error' in saved ? saved.error : '', 'dropped' in saved ? saved.dropped : 0);
  scrub.max = frames.length - 1;
  $('report').hidden = $('nav').hidden = false;
  $('switchPlayer').hidden = !(sel && (sel.players > 1 || sel.reason === 'manual'));
  $('pickLabel').textContent = 'Analyze another shot';
  say('', { detail: 'Scrub the timeline or jump to a phase.', tone: 'done' });
}

/** Forgets the clip's frames, report and overlay. The video element is released separately, by whoever ends the clip. */
function resetClip() {
  frames = []; raw = []; crowd = sel = null; res = null; missed = 0; want = -1; clipAt = 0; counted = true;
  sample = false; handButtons();
  endPick(false);
  $('report').hidden = $('nav').hidden = $('tlHover').hidden = $('pending').hidden = true;
  ctx?.clearRect(0, 0, cv.width, cv.height);
}

// Changing who's tracked. target.js keeps everyone's poses, so another player is analysed at once, without reading the
// clip again: the players in the frame on screen get the viewfinder's corner marks, and tapping one re-runs the analysis
// on them. Scrubbing still works meanwhile, to find a frame where the shooter is clear. With ?debug the same boxes stay
// up all the time, labelled with each track's number and scores.
const MIN_TAP = 44, TAG = 32; // px: no box smaller than a fingertip; room a box's tag takes above or below it

/** Places the boxes for the frame on screen over the picture, letterboxed like the video. */
function boxes() {
  const layer = $('pick');
  if (layer.hidden || !crowd || !sel || !frames.length) return;
  const W = $('stage').clientWidth, H = $('stage').clientHeight, ar = cv.width / cv.height;
  const pw = Math.min(W, H * ar), ph = pw / ar, ox = (W - pw) / 2, oy = (H - ph) / 2;
  const roof = picking ? layer.querySelector('.pick-bar').offsetHeight : 0;
  const had = /** @type {HTMLElement | null} */ (document.activeElement?.closest('.cand') ?? null)?.dataset.id;
  const list = boxesAt(crowd, sel, +scrub.value);
  $('pickBoxes').replaceChildren(...list.map(b => {
    const w = Math.min(W, Math.max(MIN_TAP, (b.box.x1 - b.box.x0) * pw)), h = Math.min(H, Math.max(MIN_TAP, (b.box.y1 - b.box.y0) * ph));
    const cx = ox + ((b.box.x0 + b.box.x1) / 2) * pw, cy = oy + ((b.box.y0 + b.box.y1) / 2) * ph;
    const x = Math.min(W - w, Math.max(0, cx - w / 2)), y = Math.min(H - h, Math.max(0, cy - h / 2));
    const el = document.createElement(picking ? 'button' : 'div'), tag = document.createElement('span');
    el.className = `cand${b.tracked ? ' on' : ''}${y - TAG >= roof ? '' : y + h + TAG <= H ? ' below' : ' in'}`;
    Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    el.dataset.id = String(b.id);
    if (picking) {
      const mid = (b.box.x0 + b.box.x1) / 2, side = mid < 0.4 ? 'on the left' : mid > 0.6 ? 'on the right' : 'in the middle';
      tag.textContent = b.tracked ? 'Tracking' : 'Track this player';
      el.setAttribute('aria-label', b.tracked ? `Keep tracking this player, ${side}` : `Track this player, ${side}`);
    } else {
      const t = b.info;
      tag.textContent = `#${b.id}  score ${t.score.toFixed(2)}  shot ${t.shot.toFixed(2)}${t.set ? '  set' : ''}`;
    }
    el.append(tag);
    return el;
  }));
  if (had) $('pickBoxes').querySelector(`[data-id="${had}"]`)?.focus();
  if (!picking) return;
  const others = list.filter(b => !b.tracked).length;
  const msg = others ? 'Tap the player who shot.' : list.length ? 'Nobody else is clear in this frame. Scrub to another.' : 'Nobody is clear in this frame. Scrub to another.';
  if ($('pickMsg').textContent !== msg) $('pickMsg').textContent = msg;
}

function startPick() {
  if (!crowd || !sel || busy) return;
  picking = true;
  $('pick').classList.remove('debug');
  $('pick').hidden = false;
  $('switchPlayer').setAttribute('aria-expanded', 'true');
  boxes();
  /** @type {HTMLElement} */ ($('pickBoxes').querySelector('.cand:not(.on)') ?? $('pickCancel')).focus();
}

/** Leaves pick mode (the ?debug boxes stay). @param {boolean} [back] put the status and focus back where they were */
function endPick(back = true) {
  const was = picking;
  picking = false;
  $('pick').classList.toggle('debug', debug);
  $('pick').hidden = !(debug && crowd && frames.length);
  $('switchPlayer').setAttribute('aria-expanded', 'false');
  if ($('pick').hidden) $('pickBoxes').replaceChildren(); else boxes();
  if (!was || !back) return;
  if (res) say('', { detail: 'Scrub the timeline or jump to a phase.', tone: 'done' });
  $('switchPlayer').focus();
}

/** Analyses player `id` instead. If they can't be analysed, the player before stays. @param {number} id a track id */
function trackPlayer(id) {
  if (!crowd || !sel || busy) return;
  if (sel.members.includes(id)) { endPick(); return; } // already tracked (any part of their track)
  const next = choose(raw, crowd, { dt: STEP, lock: id }), before = frames;
  frames = next.frames;
  const r = grade();
  if ('error' in r) {
    frames = before;
    say("Couldn't analyze that player", { detail: `${r.error} ${res ? 'Still showing the player from before.' : 'Pick another player.'}`, tone: 'err' });
    return;
  }
  sel = next;
  endPick(false);
  show(r);
  go(r.moments.release);
  $('announce').textContent = 'Now tracking the player you picked.';
  $('switchPlayer').focus();
}

$('switchPlayer').onclick = () => (picking ? endPick() : startPick());
$('pickCancel').onclick = () => endPick();
$('pickBoxes').onclick = (/** @type {MouseEvent} */ e) => {
  const b = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest('button.cand'));
  if (b) trackPlayer(+(b.dataset.id ?? -1));
};

/** @param {File} f @param {Landmarker} landmarker @param {AbortSignal} signal @param {boolean} [isSample] the sample shot */
async function loadClip(f, landmarker, signal, isSample = false) {
  if (signal.aborted) return; // another clip was chosen while this one waited its turn
  busy = true; resetClip();
  sample = isSample; handButtons();
  $('pending').hidden = false;
  try {
    say('Opening the video', { p: 'busy' });
    await openVideo(vid, f, { signal });
    $('empty').style.display = 'none';
    $('stage').classList.add('live');
    $('stage').style.setProperty('--ar', vid.videoWidth / vid.videoHeight);
    // the overlay only draws lines: display resolution is plenty, and a 4K canvas would hold 33 MB per clip
    Object.assign(cv, fitWithin(vid.videoWidth, vid.videoHeight, FRAME_MAX_SIDE));
    // a real count: the frames readFrames will analyse, ticked off as each one is tracked
    const n = frameCount(vid.duration), long = vid.duration > MAX_SECONDS ? ` · the first ${MAX_SECONDS} s of a long clip` : '';
    const track = (/** @type {number} */ done) => say('Tracking your shot', { detail: `Frame ${done} of ${n}${long}`, p: done / n });
    track(0);
    // the preview follows whoever it started on; who's analysed is decided once the whole clip is in (target.js)
    const aspect = cv.width / cv.height;
    /** @type {{ x: number, y: number, s: number } | null} */
    let near = null;
    const read = await readFrames(vid, landmarker, { tick, signal, ready, source: grab, onFrame: (i, fr) => {
      const got = follow(near, fr.people ?? [], aspect);
      near = got.c ?? near;
      draw(got.k >= 0 ? { t: fr.t, ...(fr.people ?? [])[got.k] } : undefined, i);
      track(i + 1);
    } });
    raw = read.frames; missed = read.missedSeeks; busy = false; clipAt = Date.now();
    crowd = link(raw, { aspect, dt: STEP });
    sel = choose(raw, crowd, { dt: STEP });
    frames = sel.frames;
    endPick(false); // puts up the ?debug boxes
    if (debug) console.table(sel.tracks.map(t => ({ ...t, chosen: sel?.members.includes(t.id) })));
    show(grade());
    if (res) go(res.moments.release);
    // no report, but players to pick from: start on the frame with the most of them in view
    else if (!$('nav').hidden) go(crowd.cand.reduce((b, c, i, all) => (c.length > all[b].length ? i : b), 0));
  } catch (e) {
    if (isAbort(e)) return; // the newer clip resets the page itself
    if (!(e instanceof ClipError)) console.error(e);
    releaseVideo(vid); resetClip();
    $('empty').style.display = ''; $('stage').classList.remove('live'); $('stage').style.removeProperty('--ar');
    // MediaPipe's graph stays broken after an error, failing every later clip: rebuild it rather than ask for a reload
    if (e instanceof TrackingError) { try { landmarker.close(); } catch {} start(true); }
    else {
      say("Couldn't read this video", { detail: e instanceof ClipError ? e.message : 'Something unexpected went wrong. Try again, or reload the page.', tone: 'err' });
      $('guide').open = true;
    }
  } finally { busy = false; $('pending').hidden = true; }
}

/** Reads a clip once the one before has let go of the video. @param {File | Promise<File | null>} f null: nothing to read
 * @param {boolean} [isSample] */
function run(f, isSample = false) {
  if (!pose) return;
  current.abort();
  const ctrl = current = new AbortController(), landmarker = pose;
  queue = queue.then(async () => { const got = await f; if (got) await loadClip(got, landmarker, ctrl.signal, isSample); }).catch(e => console.error(e));
}
file.onchange = () => {
  const f = file.files[0];
  file.value = ''; // so choosing the same file again still fires
  if (f) run(f);
};

// The sample shot: Mixkit 44461 (free license), a right-hander's jump shot, 3 s, no sound. The MP4 (H.264) where the
// browser says it plays it, else the WebM (VP9), which browsers without H.264 (some Linux builds) play.
const SAMPLE_MP4 = vid.canPlayType('video/mp4; codecs="avc1.4d401f"') === 'probably';
const SAMPLE = `samples/mixkit-44461-jump-shot.${SAMPLE_MP4 ? 'mp4' : 'webm'}`;
$('sample').onclick = () => {
  if (!pose) return;
  $('sample').disabled = true;
  run(fetch(SAMPLE).then(async r => {
    if (!r.ok) throw new Error(`${r.status}`);
    // typed by name, not by what the server says: a server that doesn't know .webm calls it a download
    return new File([await r.blob()], SAMPLE.split('/').pop() ?? 'sample', { type: SAMPLE_MP4 ? 'video/mp4' : 'video/webm' });
  }).catch(e => {
    console.warn(e);
    say("Couldn't load the sample", { detail: 'Check your connection, then try again.', tone: 'err' });
    return null;
  }).finally(() => { $('sample').disabled = !pose; }), true);
};

/** The hand buttons show the hand the clip on screen is analysed with; the sample's can't be changed. */
function handButtons() {
  /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('input[name=hand]')).forEach(r => { r.checked = r.value === shooter(); r.disabled = sample; });
}
/** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('input[name=hand]')).forEach(r => r.onchange = () => {
  hand = /** @type {import('./contracts.js').Hand} */ (r.value);
  try { localStorage.setItem('hand', hand); } catch {}
  if (frames.length && !busy) { show(grade()); go(+scrub.value); }
});
// Dragging the playhead with a finger, a short tick as it passes a key moment, like a detent: you feel the phases go by
// without looking down. Only for touch (a mouse has no motor) and only where the browser can (not iOS).
let finger = false, from = 0;
scrub.onpointerdown = (/** @type {PointerEvent} */ e) => { finger = e.pointerType === 'touch'; from = +scrub.value; };
scrub.onpointerup = scrub.onpointercancel = () => { finger = false; };
scrub.oninput = () => {
  const i = +scrub.value, r = res;
  // passed since the last input: between where the playhead was (exclusive) and where it is (inclusive)
  const passed = (/** @type {number} */ m) => m >= 0 && (i > from ? m > from && m <= i : m >= i && m < from);
  if (finger && r && PHASES.some(([k]) => passed(r.moments[k]))) navigator.vibrate?.(10);
  from = i;
  go(i);
};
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
  if (!b || !frames.length) return;
  // the step buttons move on press (below); a click with no pointer behind it is Enter or Space
  if (b.dataset.step) { if (e.detail === 0) step(+b.dataset.step); return; }
  if (!res) return;
  go(b.dataset.k ? res.moments[/** @type {Key} */ (b.dataset.k)] : +(b.dataset.f ?? NaN));
  $('stage').scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
});

// Holding a step button runs through the frames like holding an arrow key: one frame the moment it's pressed, then a
// steady run after a short pause. Stepping on press rather than on release is what makes the buttons feel immediate.
const HOLD_DELAY = 320, HOLD_EVERY = 66; // ms: about a keyboard's auto-repeat, ~15 frames a second
let held = 0;
const letGo = () => { clearTimeout(held); held = 0; };
/** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-step]')).forEach(b => {
  const d = +(b.dataset.step ?? 0);
  b.onpointerdown = e => {
    if (!frames.length || e.button !== 0) return;
    letGo();
    if (!step(d)) return;
    const again = () => { held = step(d) ? setTimeout(again, HOLD_EVERY) : 0; };
    held = setTimeout(again, HOLD_DELAY);
  };
  b.onpointerup = b.onpointercancel = b.onpointerleave = letGo;
  b.oncontextmenu = e => e.preventDefault(); // a long press here is a hold, not a menu
});
addEventListener('blur', letGo);
// iOS Safari only shows :active (the pressed look) on pages that listen for touches
document.addEventListener('touchstart', () => {}, { passive: true });
// the overlay is sized in screen pixels, so redraw it when the video's shown size changes (rotation, resizing)
new ResizeObserver(() => { redraw(); boxes(); }).observe($('stage'));

// arrow keys step frames anywhere except form fields (the slider and hand buttons use them already)
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && picking) { endPick(); return; }
  if (!frames.length || /** @type {Element} */ (e.target).matches?.('input, textarea') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  step(e.key === 'ArrowLeft' ? -1 : 1);
});
for (const t of [$('skel'), $('angles')]) t.onchange = redraw;

// Export and share. The image is the frame on screen with its overlay, drawn afresh at the clip's own resolution, and a
// caption strip with when it is and the two angles, so it still makes sense when it arrives in someone's messages.
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** @param {Blob} blob @param {string} name */
function download(blob, name) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const imageName = () => { const i = +scrub.value; return `shot-form-lab-${today()}-${(phaseAt(i) ?? `frame ${i + 1}`).toLowerCase().replace(/\W+/g, '-')}.png`; };
/** @returns {Promise<Blob | null>} */
async function frameImage() {
  if (!res || !frames.length) return null;
  // at least FRAME_MAX_SIDE on the long side, so a low-resolution clip still gives crisp lines and caption text
  const r = res, i = +scrub.value, k = Math.max(1, FRAME_MAX_SIDE / Math.max(cv.width, cv.height));
  const w = Math.round(cv.width * k), h = Math.round(cv.height * k), u = Math.max(w, h) / 720; // u: the overlay as on a mid-size screen
  const out = document.createElement('canvas'), x = out.getContext('2d'), ov = document.createElement('canvas');
  Object.assign(ov, { width: w, height: h });
  const o = ov.getContext('2d');
  if (!x || !o) return null;
  drawPose(o, frames[i], { ...showing(i), unit: u });
  // the caption: name, moment and time on the left; elbow and knee on the right, or below them if the frame is narrow
  const font = (/** @type {number} */ wt) => `${wt} ${13 * u}px Archivo, sans-serif`, pad = 14 * u;
  x.font = font(600);
  const left = /** @type {[string, string, number][]} */ ([['Shot Form Lab', '#F1F5F9', 600], [`  ·  ${phaseAt(i) ?? `Frame ${i + 1}`}  ·  ${frames[i].t.toFixed(2)} s`, INK.steel, 500]]);
  const right = /** @type {[string, string][]} */ ([[`Elbow ${deg(r.elbow[i])}`, INK.elbow], [`Knee ${deg(r.knee[i])}`, INK.knee]]);
  const width = (/** @type {[string, ...unknown[]][]} */ parts, /** @type {number} */ extra) => parts.reduce((a, [t]) => a + x.measureText(t).width + extra, 0);
  const lw = width(left, 0), rw = width(right, 30 * u), oneRow = lw + rw + 3 * pad <= w, row = 40 * u, foot = oneRow ? row : 2 * row - 10 * u;
  Object.assign(out, { width: w, height: h + foot });
  x.drawImage(vid, 0, 0, w, h); x.drawImage(ov, 0, 0);
  x.fillStyle = '#131822'; x.fillRect(0, h, w, foot); x.fillStyle = '#232A3B'; x.fillRect(0, h, w, Math.max(1, u));
  x.textBaseline = 'middle';
  let lx = pad;
  const y1 = h + row / 2, y2 = oneRow ? y1 : y1 + row - 10 * u;
  for (const [t, c, wt] of left) { x.font = font(wt); x.fillStyle = c; x.fillText(t, lx, y1); lx += x.measureText(t).width; }
  x.font = font(600);
  let rx = oneRow ? w - pad - rw + 15 * u : pad; // rw counts 15u of spacing after the last reading
  for (const [t, c] of right) {
    x.fillStyle = c; x.fillRect(rx, y2 - u, 10 * u, 2 * u);
    x.fillStyle = '#F1F5F9'; x.fillText(t, rx + 15 * u, y2); rx += x.measureText(t).width + 30 * u;
  }
  return new Promise(ok => out.toBlob(ok, 'image/png'));
}
const canShare = 'share' in navigator;
if (!canShare) { // no share sheet here (most desktop browsers): copy the summary instead, with a copy icon
  $('share').querySelector('.lbl').textContent = 'Copy summary';
  $('share').querySelector('path').setAttribute('d', 'M5.5 5.5V3a1 1 0 0 1 1-1H13a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-2.5M3 5.5h6.5a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1z');
}
$('share').onclick = async () => {
  if (!res) return;
  const text = shotSummary(res.metrics, res.focus, summary(res.metrics)), b = $('share');
  try {
    if (canShare) {
      const blob = await frameImage(), img = blob && new File([blob], imageName(), { type: 'image/png' });
      await navigator.share(img && navigator.canShare?.({ files: [img] }) ? { files: [img], title: 'Shot Form Lab', text } : { title: 'Shot Form Lab', text });
    } else { await navigator.clipboard.writeText(text); flash(b, 'Copied'); }
  } catch (e) { if (!isAbort(e)) flash(b, canShare ? "Couldn't share" : "Couldn't copy"); }
};
$('saveFrame').onclick = async () => {
  const blob = await frameImage();
  if (blob) { download(blob, imageName()); flash($('saveFrame'), 'Saved'); }
};
$('exportCsv').onclick = () => download(new Blob([shotsCsv(loadShots(store))], { type: 'text/csv;charset=utf-8' }), `shot-form-lab-shots-${today()}.csv`);
$('backup').onclick = () => {
  download(new Blob([backupJson(loadShots(store), new Date())], { type: 'application/json' }), `shot-form-lab-backup-${today()}.json`);
  flash($('backup'), 'Saved');
};
// both Restore buttons (the report's, and the landing page's for a new device) open the same file picker
const restoreLandBtn = $('restoreLand').querySelector('button');
$('restore').onclick = restoreLandBtn.onclick = () => $('restoreFile').click();
$('restoreFile').onchange = async () => {
  const input = $('restoreFile'), f = input.files?.[0];
  if (!f) return;
  input.value = ''; // the same file can be picked again
  /** @type {ReturnType<typeof restoreShots>} */
  let r = { ok: false, error: BACKUP_ERROR }; // too big to be a backup (a video picked by mistake), or unreadable
  if (f.size <= BACKUP_MAX_BYTES) try { r = restoreShots(store, await f.text()); } catch {}
  const msg = 'error' in r ? r.error : r.added ? `Restored ${r.added} shot${r.added === 1 ? '' : 's'}.` : 'Nothing new: those shots are already here.';
  $('announce').textContent = msg;
  if (res) { history(res); $('histNote').textContent = `${msg} ${$('histNote').textContent}`; return; }
  // the landing page: no report yet, so say where the shots will show up
  const added = 'added' in r && r.added > 0;
  $('restoreLandMsg').textContent = added ? `${msg} They'll show in your trends after your next shot.` : msg;
  restoreLandBtn.hidden = added;
  restoreLandBtn.textContent = 'error' in r ? 'Choose another file' : 'Restore a backup';
};
$('homeTipOk').onclick = () => {
  try { store.setItem(TIP_DONE, '1'); } catch {} // blocked storage: it just shows again next time
  $('homeTip').hidden = true;
  $('keep').focus();
};
// a bad take shouldn't skew the averages: take this shot out, or put it back
$('keep').onclick = () => {
  if (!res) return;
  if (loadShots(store).some(s => s.at === clipAt)) { if (removeShot(store, clipAt)) counted = false; history(res); }
  else { counted = true; const saved = saveShot(store, clipAt, res.metrics); history(res, 'error' in saved ? saved.error : '', 'dropped' in saved ? saved.dropped : 0); }
  $('keep').focus();
};
// clearing asks in place, next to the button, not in a browser dialog
const closeConfirm = () => { $('confirm').hidden = true; $('histActs').hidden = false; $('clear').focus(); };
$('clear').onclick = () => {
  const n = loadShots(store).length;
  $('confirmText').textContent = `Delete ${n === 1 ? 'the saved shot' : `all ${n} saved shots`}? This can't be undone.`;
  $('histActs').hidden = true; $('confirm').hidden = false; $('confirmNo').focus();
};
$('confirmNo').onclick = closeConfirm;
$('confirm').onkeydown = (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Escape') closeConfirm(); };
$('confirmYes').onclick = () => {
  clearShots(store); counted = false;
  if (res) history(res);
  $('announce').textContent = 'Saved shots deleted.';
  $('keep').focus();
};

/** Loads the pose engine, or rebuilds it after a tracking failure (again); the picker is off until it's ready. */
function start(again = false) {
  pose = undefined; file.disabled = $('sample').disabled = true; $('pickBtn').classList.add('off');
  const first = again ? 'Restarting the pose engine' : 'Loading the pose engine', why = again ? 'Tracking hit an error, so it starts afresh.' : '';
  say(first, { detail: why, p: 'busy' });
  loadLandmarker((got, total) => (got < total
    ? say('Downloading the pose model', { detail: `${(got / MB).toFixed(1)} of ${(total / MB).toFixed(1)} MB`, p: got / total })
    : say(again ? first : 'Starting the pose engine', { detail: why, p: 'busy' })))
    .then(({ landmarker, delegate }) => {
      pose = landmarker; file.disabled = $('sample').disabled = false; $('pickBtn').classList.remove('off');
      say('Ready', { detail: again ? 'Choose the clip again.'
        : delegate === 'CPU' ? 'Choose a clip of one jump shot. No graphics acceleration here, so tracking is slower.' : 'Choose a clip of one jump shot.' });
    }, e => { console.error(e); say("Couldn't load the pose engine", { detail: 'Check your connection, then reload the page.', tone: 'err' }); });
}
$('restoreLand').hidden = loadShots(store).length > 0;
start();
