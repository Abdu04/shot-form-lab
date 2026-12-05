// @ts-check
// What the browser can promise about keeping saved shots. Pure, so it's tested without a browser.

/**
 * Safari on iPhone or iPad, in a browser tab: Safari can clear a site's data after 7 days without a visit unless it's
 * on the Home Screen, so these are the visitors to tell. Other iOS browsers and in-app views keep their own storage.
 * @param {{ userAgent: string, maxTouchPoints: number, standalone?: boolean }} nav
 */
export function iosSafari({ userAgent: ua, maxTouchPoints, standalone }) {
  if (standalone) return false;
  const apple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1); // iPadOS asks for the desktop site
  return apple && /Version\/[\d.]+.*Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua);
}

/**
 * Asks the browser to keep this site's storage (so saved shots aren't cleared under storage pressure), unless it
 * already does. Resolves to whether storage is persistent; false where the browser has no answer.
 * @param {{ persisted?: () => Promise<boolean>, persist?: () => Promise<boolean> } | undefined} storage navigator.storage
 */
export async function persistOnce(storage) {
  if (!storage?.persisted || !storage.persist) return false;
  try { return (await storage.persisted()) || (await storage.persist()); } catch { return false; }
}
