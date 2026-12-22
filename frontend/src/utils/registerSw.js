// Registers /sw.js (built by scripts/swPlugin.mjs) where it belongs: a
// production web build. Not in the native apps, which load the bundle from the
// device already and point their API at a server of the user's choosing (or
// answer it on the device), not wherever device mode can run (the native apps
// and the VITE_DEVICE_WEB harness, where /api never reaches a server), not in
// the demo (served from a sub-path with a fixture fetch shim), and not in dev,
// where a cached shell would fight Vite's hot reload.
// Nor where the server says the page must have none (`disabled`): its own
// self-signed HTTPS port, where Safari's worker could not reach it (issue #201).
export function shouldRegisterSw({ native, device, prod, demo, supported, disabled = false }) {
  return !native && !device && !!prod && !demo && !!supported && !disabled;
}

// The server marks index.html when the page must run without a worker
// (backend/src/utils/staticCache.js NO_WORKER_META).
export function workerDisabledByServer(doc) {
  return !!(doc && typeof doc.querySelector === 'function' && doc.querySelector('meta[name="bindarr-sw"][content="off"]'));
}

// A worker registered here before the server said not to: unregistered, its
// offline caches deleted, and the page reloaded once if it was controlling it,
// since its requests go through that worker until then.
function retireWorkers() {
  const RELOADED = 'bindarr_sw_retired';
  (async () => {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map(r => r.unregister()));
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      await Promise.all(names.filter(n => n.startsWith('bindarr-')).map(n => caches.delete(n)));
    }
    let reloaded = null;
    try { reloaded = sessionStorage.getItem(RELOADED); } catch { /* storage blocked */ }
    if (navigator.serviceWorker.controller && !reloaded) {
      try { sessionStorage.setItem(RELOADED, '1'); } catch { return; }
      window.location.reload();
    }
  })().catch(() => {});
}

export function registerServiceWorker({ native, device, env }) {
  const supported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const disabled = workerDisabledByServer(typeof document !== 'undefined' ? document : null);
  if (disabled && supported) retireWorkers();
  if (!shouldRegisterSw({ native, device, prod: env.PROD, demo: env.VITE_DEMO, supported, disabled })) return;
  // After load, so the worker's precache downloads never compete with the
  // first paint.
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(err => console.warn('Service worker registration failed:', err));
  });
}

// Tells the worker which interface language to keep for offline use. Called on
// every load and switch (utils/i18n.jsx). To all the workers there are: on a
// first visit the page is not controlled yet, and after an upgrade the new one
// has to fetch its own copy while the server is still reachable. Where no worker
// is registered, `ready` never settles and nothing happens.
let offlineLanguage = null;
let watching = false;

export function keepLanguageOffline(code, container = globalThis.navigator?.serviceWorker) {
  if (!container) return;
  offlineLanguage = code;
  const tell = (worker) => worker?.postMessage({ type: 'language', code: offlineLanguage });
  container.ready.then((registration) => {
    [registration.installing, registration.waiting, registration.active].forEach(tell);
    if (watching) return;
    watching = true;
    registration.addEventListener('updatefound', () => tell(registration.installing));
  }).catch(() => {});
}
