// A stand-in for HTMLVideoElement with just the parts pose.js touches, plus switches for the ways real videos fail.
// `live` lists the listeners still attached, so a test can check nothing is left behind.
export class FakeVideo extends EventTarget {
  /**
   * @param {{ load?: 'data' | 'error' | 'never', error?: number, duration?: number, realDuration?: number, width?: number,
   *   height?: number, play?: 'resolve' | 'reject' | 'hang', seeks?: boolean }} [opts] realDuration: what an Infinity
   *   duration turns into once the video is sought to the end; error: MediaError code for load 'error'
   */
  constructor(opts = {}) {
    super();
    this.opts = { load: 'data', error: 4, duration: 2, width: 640, height: 360, play: 'resolve', seeks: true, ...opts };
    this.live = []; this.paused = true; this.onseeked = null; this._src = ''; this._t = 0;
    this.reset();
  }
  reset() { Object.assign(this, { error: null, readyState: 0, videoWidth: 0, videoHeight: 0, duration: NaN }); }
  addEventListener(type, fn, o) { this.live.push([type, fn]); super.addEventListener(type, fn, o); }
  removeEventListener(type, fn, o) { this.live = this.live.filter(([t, f]) => !(t === type && f === fn)); super.removeEventListener(type, fn, o); }
  set src(v) { this._src = v; this.reset(); if (v) setTimeout(() => this.loaded(), 1); }
  get src() { return this._src; }
  loaded() {
    const o = this.opts;
    if (o.load === 'error') { this.error = { code: o.error }; this.dispatchEvent(new Event('error')); }
    if (o.load === 'data') { Object.assign(this, { duration: o.duration, videoWidth: o.width, videoHeight: o.height, readyState: 4 }); this.dispatchEvent(new Event('loadeddata')); }
  }
  play() {
    this.paused = false;
    const p = this.opts.play;
    return p === 'resolve' ? Promise.resolve() : p === 'reject' ? Promise.reject(new Error('NotAllowedError')) : new Promise(() => {});
  }
  pause() { this.paused = true; }
  removeAttribute(name) { if (name === 'src') this._src = ''; }
  load() { this.reset(); }
  set currentTime(t) {
    this._t = t;
    if (t >= 1e9 && this.opts.realDuration) { this.duration = this.opts.realDuration; this._t = this.duration; }
    if (this.opts.seeks) queueMicrotask(() => this.onseeked?.());
  }
  get currentTime() { return this._t; }
}

export const clip = (type = 'video/quicktime') => new File(['not really a video'], 'shot.mov', { type });
