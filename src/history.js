// @ts-check
// Saved shots on this device: one entry per clip, graded readings keyed by rule id, oldest first.
import { RULES } from './rules.js';

export const STORAGE_KEY = 'shots';
export const MAX_SHOTS = 50; // keeps storage small
const SAVE_ERROR = "This shot couldn't be saved on this device (storage is full or blocked), so it isn't in your trends.";
/** @type {import('./contracts.js').Status[]} */
const SAVED = ['ok', 'fix', 'close']; // readings worth trending; skipped and missing ones would only add noise
// ids map to themselves; rule names are how shots were keyed before ids existed
/** @type {Map<string, import('./contracts.js').RuleId>} */
const ID = new Map(RULES.flatMap(r => [[r.id, r.id], [r.name, r.id]]));

/** @typedef {import('./contracts.js').Shot} Shot */

/**
 * Storage is user-editable and may hold older formats: keep only well-formed shots and finite readings of known rules,
 * and only the newest MAX_SHOTS, so a corrupted runaway list can't slow every report down.
 * @param {string | null} raw
 * @returns {Shot[]}
 */
export function parseShots(raw) {
  let data;
  try { data = JSON.parse(raw ?? 'null'); } catch { return []; }
  if (!Array.isArray(data)) return [];
  return data.filter(s => s && typeof s === 'object' && Number.isFinite(s.at) && s.v && typeof s.v === 'object').slice(-MAX_SHOTS)
    .map(s => ({ at: s.at, v: Object.fromEntries(Object.entries(s.v).flatMap(([k, v]) => (ID.has(k) && Number.isFinite(v) ? [[ID.get(k), v]] : []))) }));
}

/** @param {Pick<Storage, 'getItem'>} storage @returns {Shot[]} */
export function loadShots(storage) {
  try { return parseShots(storage.getItem(STORAGE_KEY)); } catch { return []; } // unreadable storage: no history; saveShot reports it
}

/**
 * When the write is refused, retries with the oldest half dropped, down to this shot alone: localStorage is shared by
 * every page on the origin (all of a user's GitHub Pages projects), so something else may have filled it.
 * @param {Pick<Storage, 'getItem' | 'setItem'>} storage
 * @param {number} at the clip's id; re-grading the same clip (e.g. switching hands) replaces its entry
 * @param {import('./contracts.js').Metric[]} metrics
 * @returns {{ ok: true, shots: Shot[], dropped: number } | { ok: false, error: string }} dropped = old shots removed to fit
 */
export function saveShot(storage, at, metrics) {
  const v = Object.fromEntries(metrics.filter(m => SAVED.includes(m.status)).map(m => [m.id, Math.round(m.v * 100) / 100]));
  const all = loadShots(storage).filter(s => s.at !== at).concat({ at, v }).slice(-MAX_SHOTS);
  for (let keep = all.length; keep > 0; keep = Math.floor(keep / 2)) {
    const shots = all.slice(-keep);
    try { storage.setItem(STORAGE_KEY, JSON.stringify(shots)); return { ok: true, shots, dropped: all.length - keep }; } catch {}
  }
  return { ok: false, error: SAVE_ERROR };
}

/**
 * Takes one clip's entry out, for a shot that shouldn't count (a bad take, the wrong player). saveShot puts it back.
 * @param {Pick<Storage, 'getItem' | 'setItem'>} storage @param {number} at the clip's id @returns {boolean} false if storage refused
 */
export function removeShot(storage, at) {
  try { storage.setItem(STORAGE_KEY, JSON.stringify(loadShots(storage).filter(s => s.at !== at))); return true; } catch { return false; }
}

export const BACKUP_ERROR = "This file isn't a Shot Form Lab backup.";
export const RESTORE_SAVE_ERROR = "Couldn't restore: storage on this device is full or blocked.";
export const BACKUP_MAX_BYTES = 1_000_000; // 50 shots are about 20 KB: anything this big is the wrong file, so it isn't read

/** A backup file's text: what it is, its format version, when it was made, and the shots. @param {Shot[]} shots @param {Date} now */
export const backupJson = (shots, now) => JSON.stringify({ app: 'shot-form-lab', version: 1, exported: now.toISOString(), shots });

/**
 * Merges a backup into this device's shots. A shot that's already here keeps its stored readings, so restoring the
 * same file twice adds nothing; entries the storage parser wouldn't keep are dropped. Only the newest MAX_SHOTS stay.
 * @param {Pick<Storage, 'getItem' | 'setItem'>} storage
 * @param {string} text the file's contents
 * @returns {{ ok: true, added: number, total: number } | { ok: false, error: string }}
 */
export function restoreShots(storage, text) {
  let data;
  try { data = JSON.parse(text); } catch { return { ok: false, error: BACKUP_ERROR }; }
  if (!data || data.app !== 'shot-form-lab' || !Array.isArray(data.shots)) return { ok: false, error: BACKUP_ERROR };
  const here = loadShots(storage), have = new Set(here.map(s => s.at));
  const fresh = parseShots(JSON.stringify(data.shots)).filter(s => !have.has(s.at));
  const all = [...here, ...fresh].sort((a, b) => a.at - b.at).slice(-MAX_SHOTS);
  try { storage.setItem(STORAGE_KEY, JSON.stringify(all)); } catch { return { ok: false, error: RESTORE_SAVE_ERROR }; }
  return { ok: true, added: all.filter(s => !have.has(s.at)).length, total: all.length };
}

/** @param {Pick<Storage, 'removeItem'>} storage @returns {boolean} false if storage refused */
export function clearShots(storage) {
  try { storage.removeItem(STORAGE_KEY); return true; } catch { return false; }
}

/**
 * Per metric: the graded readings as [shot index, value], their mean, spread (sample SD) and how many hit the range.
 * @param {Shot[]} shots oldest first
 * @param {import('./contracts.js').Metric[]} metrics this shot's, for ranges and order
 * @returns {import('./contracts.js').Trend[]} metrics with no readings are left out
 */
export function trends(shots, metrics) {
  return metrics.map(metric => {
    /** @type {[number, number][]} */
    const pts = shots.flatMap((s, i) => { const v = s.v[metric.id]; return Number.isFinite(v) ? [[i, /** @type {number} */ (v)]] : []; });
    const n = pts.length, mean = pts.reduce((a, [, v]) => a + v, 0) / n;
    const sd = n > 1 ? Math.sqrt(pts.reduce((a, [, v]) => a + (v - mean) ** 2, 0) / (n - 1)) : NaN;
    return { metric, pts, n, mean, sd, hits: pts.filter(([, v]) => v >= metric.lo && v <= metric.hi).length };
  }).filter(t => t.n);
}
