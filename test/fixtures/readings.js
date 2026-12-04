// In-range readings for every rule, so a test can push one reading out and see what grading does with it.
export const base = { knee: 120, setElbow: 85, alignment: 0, extension: 170, releaseHeight: 150, wristSnap: 60, hold: 0.5, guideHand: 0, timing: 0, lean: 5 };
/** @param {Record<string, number>} [over] */
export const ms = (over = {}) => Object.fromEntries(Object.entries({ ...base, ...over }).map(([k, v]) => [k, { v, frame: 0, conf: 0.95 }]));
export const by = (metrics, id) => metrics.find(m => m.id === id);
