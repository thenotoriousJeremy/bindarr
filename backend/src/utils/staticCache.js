// How browsers may cache the built frontend (frontend/dist).
//
// Only Vite's output under assets/ is content-hashed: a changed file is a
// changed URL, so a year and `immutable` is safe there, and it is what keeps a
// reload from revalidating the whole bundle on a phone.
//
// Everything else in dist/ keeps its name across releases — /ort/ (the
// onnxruntime-web .wasm and .mjs that scripts/copy-ort.mjs stages under fixed
// names), the manifest, the logo, index.html itself. They used to get the same
// year-long immutable header as assets/. After an onnxruntime upgrade a
// returning browser would keep last release's .wasm beside this release's
// loader, session creation would fail, and the scanner would drop to the pure-JS
// contour detector at 200 ms+ a frame without a word. These are revalidated
// instead: `no-cache` plus the ETag and Last-Modified serve-static sets, so an
// unchanged file costs a ~200-byte 304. /models/cornelius.onnx, served by its own
// route in server.js, already worked this way for the same reason.
const fs = require('fs');
const path = require('path');
const express = require('express');
const { sendFileAt } = require('./sendFileAt');

const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'public, no-cache';

function cacheControlFor(distPath, filePath) {
  return path.relative(distPath, filePath).split(path.sep)[0] === 'assets' ? IMMUTABLE : REVALIDATE;
}

// Served as /sw.js where the page must run without a service worker (see
// serveFrontend's noServiceWorker). It takes over from a worker installed there
// before, deletes the offline caches, unregisters itself and reloads the pages the
// old worker controlled, so they load straight from the network. It installs
// without a single request of its own (the requests are what fail) and has no
// fetch handler, so nothing goes through it meanwhile.
const RETIRING_WORKER = `// Bindarr: no service worker on this address (see utils/staticCache.js).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(n => n.startsWith('bindarr-')).map(n => caches.delete(n)));
    await self.registration.unregister();
    const pages = await self.clients.matchAll({ type: 'window' });
    await Promise.all(pages.map(page => page.navigate(page.url).catch(() => {})));
  })());
});
`;

// What index.html carries there, so the page registers no worker
// (frontend/src/utils/registerSw.js).
const NO_WORKER_META = '<meta name="bindarr-sw" content="off">';

function withoutWorker(html) {
  const head = /<head[^>]*>/i.exec(html);
  return head
    ? html.slice(0, head.index + head[0].length) + NO_WORKER_META + html.slice(head.index + head[0].length)
    : NO_WORKER_META + html;
}

// The built SPA: its files, then index.html for any other GET outside /api, so a
// client-side route survives a reload.
//
// `noServiceWorker(req)` says the page must run without a service worker for this
// request (utils/tls viaSelfSignedTls: our own self-signed HTTPS port, issue #201).
// Its /sw.js is then RETIRING_WORKER and its index.html says not to register one.
function serveFrontend(distPath, { noServiceWorker = () => false } = {}) {
  const router = express.Router();
  router.get('/sw.js', (req, res, next) => {
    if (!noServiceWorker(req)) return next();
    res.set({ 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': REVALIDATE });
    res.send(RETIRING_WORKER);
  });
  router.use(express.static(distPath, {
    index: false,
    setHeaders: (res, filePath) => res.setHeader('Cache-Control', cacheControlFor(distPath, filePath)),
  }));
  // A hashed asset static did not find — a chunk of the previous build, asked for
  // by a tab left open across an upgrade — is a 404, never index.html: as HTML with
  // a 200 the import fails on a MIME error that reads like an app bug, and a cache
  // in front of us may keep the page under the asset's URL.
  router.use('/assets', (req, res) => res.status(404).end());
  router.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    if (noServiceWorker(req)) {
      fs.promises.readFile(path.join(distPath, 'index.html'), 'utf8').then((html) => {
        res.set('Cache-Control', REVALIDATE);
        res.type('html').send(withoutWorker(html));
      }, () => { if (!res.headersSent) res.status(404).end(); });
      return;
    }
    // Revalidated like everything unhashed: it names the hashed bundle, so a copy
    // kept without asking would hold a browser on the previous release.
    sendFileAt(res, path.join(distPath, 'index.html'), { headers: { 'Cache-Control': REVALIDATE } });
  });
  return router;
}

module.exports = { serveFrontend, cacheControlFor, IMMUTABLE, REVALIDATE, NO_WORKER_META };
