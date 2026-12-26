// Keeps the screen on until the returned function is called. The browser lets go of the lock
// when the page is hidden, so it is asked for again when the page is back. Does nothing where
// the browser has no Wake Lock (iOS Safari before 16.4, and it needs HTTPS or localhost).
export function keepScreenOn(nav = globalThis.navigator, doc = globalThis.document) {
  if (!nav?.wakeLock) return () => {};
  let lock = null;
  let asking = false;
  let done = false;
  const ask = async () => {
    if (done || asking || doc.visibilityState !== 'visible' || (lock && !lock.released)) return;
    asking = true;
    try { lock = await nav.wakeLock.request('screen'); } catch { /* refused, a low battery say */ }
    asking = false;
    if (done) lock?.release().catch(() => {});
  };
  doc.addEventListener('visibilitychange', ask);
  ask();
  return () => {
    done = true;
    doc.removeEventListener('visibilitychange', ask);
    lock?.release().catch(() => {});
  };
}
