// The installable app is a chain of files pointing at each other: index.html ->
// manifest -> icons, main.jsx -> registerSw -> /sw.js -> swPlugin. The manifest
// this replaced was present for months and never worked (unlinked, icons 404ing,
// no name or start_url), so these check the links, not the files.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { existsSync, readFileSync } from 'node:fs';
import { keepLanguageOffline, shouldRegisterSw, workerDisabledByServer } from './registerSw.js';
import { inlinePolicy, localeChunks, precacheList } from '../../scripts/swPlugin.mjs';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const html = read('index.html');
const manifest = JSON.parse(read('public/manifest.webmanifest'));

// PNG width/height from the IHDR chunk.
function pngSize(p) {
  const buf = readFileSync(new URL(p, root));
  assert.equal(buf.toString('ascii', 1, 4), 'PNG', `${p} is a PNG`);
  return `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`;
}

test('index.html links the manifest, a theme colour and the iOS icon', () => {
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, /<meta name="theme-color" content="#0a0f1d"/);
  const apple = /<link rel="apple-touch-icon" href="([^"]+)"/.exec(html);
  assert.ok(apple, 'iOS ignores manifest icons');
  assert.equal(pngSize(`public${apple[1]}`), '180x180');
});

test('the manifest has what Chrome needs to offer installation', () => {
  for (const field of ['name', 'short_name', 'start_url', 'display', 'background_color', 'theme_color']) {
    assert.ok(manifest[field], `manifest.${field}`);
  }
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
});

test('every manifest icon exists at the size it claims', () => {
  for (const icon of manifest.icons) {
    const p = `public${icon.src}`;
    assert.ok(existsSync(new URL(p, root)), `${icon.src} missing`);
    assert.equal(pngSize(p), icon.sizes, icon.src);
    assert.equal(icon.type, 'image/png');
    // "any maskable" on one icon makes Chrome use a padded icon everywhere or a
    // cropped one everywhere; separate entries let each context pick.
    assert.ok(['any', 'maskable'].includes(icon.purpose), `${icon.src}: one purpose per icon`);
  }
  const has = (purpose, sizes) => manifest.icons.some(i => i.purpose === purpose && i.sizes === sizes);
  assert.ok(has('any', '192x192') && has('any', '512x512'), '192 and 512 are required');
  assert.ok(has('maskable', '512x512'), 'Android crops launcher icons; maskable keeps the artwork');
});

test('the worker registers only on a production web build', () => {
  const ok = { native: false, device: false, prod: true, demo: undefined, supported: true };
  assert.equal(shouldRegisterSw(ok), true);
  assert.equal(shouldRegisterSw({ ...ok, native: true }), false, 'Capacitor serves the bundle from disk');
  assert.equal(shouldRegisterSw({ ...ok, device: true }), false, 'device mode answers /api in the page');
  assert.equal(shouldRegisterSw({ ...ok, prod: false }), false, 'dev: would fight hot reload');
  assert.equal(shouldRegisterSw({ ...ok, demo: 'true' }), false, 'demo runs on a sub-path with a fetch shim');
  assert.equal(shouldRegisterSw({ ...ok, supported: false }), false);
  assert.equal(shouldRegisterSw({ ...ok, disabled: true }), false, "the server's own self-signed HTTPS port (#201)");
  assert.match(read('src/main.jsx'), /registerServiceWorker\(\{ native: isNative, device: canRunOnDevice/);
  assert.match(read('vite.config.js'), /deviceWeb \? \[servePublicOrt\] : \[serviceWorker\(\{ version: pkg\.version \}\)\]/);
});

test('index.html marked by the server means no worker', () => {
  // The server adds the meta on its own self-signed HTTPS port, where Safari's
  // worker cannot reach it (backend/src/utils/staticCache.js NO_WORKER_META).
  const doc = (metas) => ({ querySelector: (sel) => metas.find(m => sel === 'meta[name="bindarr-sw"][content="off"]' && m.name === 'bindarr-sw' && m.content === 'off') || null });
  assert.equal(workerDisabledByServer(doc([{ name: 'bindarr-sw', content: 'off' }])), true);
  assert.equal(workerDisabledByServer(doc([{ name: 'theme-color', content: '#0a0f1d' }])), false);
  assert.equal(workerDisabledByServer(null), false, 'no document (a test, a worker)');
  assert.ok(!html.includes('bindarr-sw'), 'the built page registers one; only the server marks it');
});

test('the build precaches hashed js/css only, never maps, /ort or oversized chunks', () => {
  const bundle = {
    a: { type: 'chunk', fileName: 'assets/index-abc.js', code: 'x' },
    b: { type: 'asset', fileName: 'assets/index-abc.css', source: 'y' },
    c: { type: 'asset', fileName: 'assets/index-abc.js.map', source: 'z' },
    d: { type: 'asset', fileName: 'ort/ort-wasm-simd-threaded.mjs', source: 'w' },
    e: { type: 'chunk', fileName: 'assets/huge-abc.js', code: 'h'.repeat(2 * 1024 * 1024) },
    f: { type: 'asset', fileName: 'index.html', source: '<html>' },
  };
  assert.deepEqual(precacheList(bundle), ['/assets/index-abc.css', '/assets/index-abc.js']);
});

test('the inlined policy is a valid classic script', () => {
  const src = inlinePolicy(read('src/utils/swPolicy.js'));
  assert.doesNotMatch(src, /^export /m);
  // Parses as a non-module script body.
  assert.doesNotThrow(() => new Function(src));
  assert.throws(() => inlinePolicy("import x from 'y';\nexport const a = 1;"), /must not import/);
});

const languageBundle = {
  app: { type: 'chunk', fileName: 'assets/index-a.js', code: 'x', imports: [], moduleIds: ['/app/src/main.jsx'] },
  de: { type: 'chunk', fileName: 'assets/de-a.js', code: 'x', facadeModuleId: '/app/src/locales/de.json' },
  pt: { type: 'chunk', fileName: 'assets/pt-BR-a.js', code: 'x', facadeModuleId: 'C:\\app\\src\\locales\\pt-BR.json' },
  device: { type: 'chunk', fileName: 'assets/backend-a.js', code: 'x', moduleIds: ['/app/src/device/generated/backend.js'] },
};

test('a first visit downloads neither the phone backend nor every language', () => {
  assert.deepEqual(precacheList(languageBundle), ['/assets/index-a.js']);
  assert.deepEqual(localeChunks(languageBundle), { de: ['/assets/de-a.js'], 'pt-BR': ['/assets/pt-BR-a.js'] });
  const broken = { ...languageBundle, app: { ...languageBundle.app, imports: ['assets/backend-a.js'] } };
  assert.throws(() => precacheList(broken), /imports assets\/backend-a\.js/);
});

// worker.js as swPlugin assembles it, against stand-ins for the browser.
function startWorker({ stores = new Map(), locales, version = '1' } = {}) {
  const handlers = {};
  const fetched = [];
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    return {
      match: async (key) => entries.get(key)?.clone(),
      put: async (key, res) => { entries.set(String(key.url || key), res); },
      add: async () => {},
    };
  };
  const context = vm.createContext({
    self: { addEventListener: (type, fn) => { handlers[type] = fn; }, clients: { claim: async () => {} }, location: { origin: 'https://bindarr.test' } },
    caches: { open, keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n) },
    fetch: async (url) => {
      fetched.push(String(url.url || url));
      return new Response('x', { headers: { 'Content-Type': 'text/javascript' } });
    },
    Request: class { constructor(url) { this.url = url; } },
    Response, Headers, URL, crypto, TextEncoder,
  });
  vm.runInContext([
    `const SW_VERSION = '${version}';`,
    'const PRECACHE = [];',
    `const LOCALE_CHUNKS = ${JSON.stringify(locales)};`,
    inlinePolicy(read('src/utils/swPolicy.js')),
    read('src/sw/worker.js'),
  ].join('\n'), context);
  const fire = async (type, data) => {
    const waits = [];
    handlers[type]({ data, waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  };
  return { stores, fetched, fire };
}

test('the worker keeps the language in use, and the next build fetches its copy', async () => {
  const first = startWorker({ locales: { de: ['/assets/de-a.js'], fr: ['/assets/fr-a.js'] } });
  await first.fire('install');
  assert.ok(!first.fetched.some(u => u.startsWith('/assets/')), 'no language known yet, none fetched');
  await first.fire('message', { type: 'language', code: 'de' });
  assert.ok(first.stores.get('bindarr-shell-1').has('/assets/de-a.js'));
  assert.ok(!first.stores.get('bindarr-shell-1').has('/assets/fr-a.js'));

  const next = startWorker({ stores: first.stores, version: '2', locales: { de: ['/assets/de-b.js'], fr: ['/assets/fr-b.js'] } });
  await next.fire('install');
  assert.ok(next.stores.get('bindarr-shell-2').has('/assets/de-b.js'), 'fetched while installing, so still online');
  await next.fire('activate');
  assert.ok(!next.stores.has('bindarr-shell-1'), 'the old language file goes with the old build');

  await next.fire('message', { type: 'language', code: 'en' });
  await next.fire('message', { type: 'language', code: '__proto__' });
  assert.equal(next.fetched.filter(u => u.startsWith('/assets/')).length, 1, 'English and unknown codes fetch nothing');
});

test('an offline app starts from what the install downloaded', () => {
  // `Vary: Origin` (the server's CORS middleware) hid those copies from the
  // page's own requests: a white page on the first offline reload.
  assert.match(read('src/sw/worker.js'), /caches\.match\(req, \{ ignoreVary: true \}\)/);
});

test('the page tells every worker which language to keep', async () => {
  const told = [];
  const worker = (name) => ({ postMessage: (m) => told.push(`${name}:${m.code}`) });
  let onUpdate;
  const registration = { active: worker('active'), waiting: null, installing: null, addEventListener: (_t, fn) => { onUpdate = fn; } };
  const container = { ready: Promise.resolve(registration) };
  keepLanguageOffline('de', container);
  await container.ready;
  keepLanguageOffline('fr', container);
  await container.ready;
  registration.installing = worker('installing');
  onUpdate();
  assert.deepEqual(told, ['active:de', 'active:fr', 'installing:fr']);
  keepLanguageOffline('de', undefined);   // no service worker support: nothing to do
});
