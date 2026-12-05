import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iosSafari, persistOnce } from '../src/device.js';

const UA = {
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  iphoneFirefox: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
  iphoneInstagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
};

test('the Home Screen tip is for Safari on iPhone and iPad only', () => {
  assert.equal(iosSafari({ userAgent: UA.iphoneSafari, maxTouchPoints: 5 }), true);
  assert.equal(iosSafari({ userAgent: UA.macSafari, maxTouchPoints: 5 }), true, 'iPadOS Safari reports itself as a Mac, with touch');
  assert.equal(iosSafari({ userAgent: UA.macSafari, maxTouchPoints: 0 }), false, 'a real Mac');
  for (const ua of [UA.iphoneChrome, UA.iphoneFirefox, UA.iphoneInstagram, UA.android]) assert.equal(iosSafari({ userAgent: ua, maxTouchPoints: 5 }), false, ua);
});

test('no tip once the page runs from the Home Screen', () => {
  assert.equal(iosSafari({ userAgent: UA.iphoneSafari, maxTouchPoints: 5, standalone: true }), false);
});

test('persistent storage is asked for once, and only where the browser offers it', async () => {
  assert.equal(await persistOnce(undefined), false);
  assert.equal(await persistOnce({}), false);
  let asked = 0;
  assert.equal(await persistOnce({ persisted: async () => true, persist: async () => { asked++; return true; } }), true);
  assert.equal(asked, 0, 'already persistent: no request');
  assert.equal(await persistOnce({ persisted: async () => false, persist: async () => { asked++; return false; } }), false);
  assert.equal(asked, 1);
  assert.equal(await persistOnce({ persisted: async () => { throw new Error('nope'); }, persist: async () => true }), false, 'a failing browser call is no answer');
});
