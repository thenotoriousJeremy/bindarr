// Device mode's own files (device/scanAssets.js and device/runtime.js) on a phone made of
// memory (fakeNative.js) and, for the runtime, a made-up backend (fakeBackend.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installBrowserGlobals } from './renderHarness.js';

installBrowserGlobals();
// The format is the backend's, and so is the code that reads it.
const segments = createRequire(import.meta.url)('../../../backend/src/utils/catalogSegments.js');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const BASE = 'https://release.test';

let vite;
let phone;
let assets;
const cacheDir = mkdtempSync(join(tmpdir(), 'bindarr-device-'));
const here = (file) => fileURLToPath(new URL(file, import.meta.url));
before(async () => {
  const { createServer } = await import('vite');
  vite = await createServer({
    root: here('../..'), configFile: false, logLevel: 'silent', appType: 'custom', cacheDir,
    resolve: {
      alias: [
        { find: /^@capacitor(-community)?\/(core|filesystem|file-transfer|sqlite)$/, replacement: here('./fakeNative.js') },
        { find: /^\.\/generated\/backend\.js$/, replacement: here('./fakeBackend.js') },
      ],
    },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  phone = await vite.ssrLoadModule('/src/utils/fakeNative.js');
  assets = await vite.ssrLoadModule('/src/device/scanAssets.js');
  // What the CDN serves, and what the app reads back off its own disk.
  globalThis.fetch = async (url) => {
    const bytes = url.startsWith('file:///') ? phone.files.get(url.slice(8)) : phone.served.get(url);
    return bytes ? new Response(bytes) : new Response('', { status: 404 });
  };
});
after(async () => {
  await vite.close();
  rmSync(cacheDir, { recursive: true, force: true });
});

const model = Uint8Array.from({ length: 64 }, (_, i) => i);
const MODELS = [{ name: 'model.onnx', bytes: model.length, sha256: sha256(model), repo: 'r', file: 'model.onnx' }];
const HF = 'https://huggingface.co/r/resolve/main/model.onnx';
const segment = (generation, seq, ids) => segments.encodeSegment({
  key: 'lorcana-en', game: 'lorcana', lang: 'English', dim: 2, generation, seq, base: seq === 0, ids,
  vectors: Float32Array.from(ids.flatMap(() => [1, 0])),
});
// Publishes a catalog of one segment, and answers its file name.
function publish(generation, ids, { damaged = false } = {}) {
  const name = `lorcana-en-${generation}.seg`;
  const bytes = segment(generation, 0, ids);
  phone.served.set(`${BASE}/${name}`, damaged ? bytes.map((b, i) => (i === bytes.length - 1 ? b ^ 1 : b)) : bytes);
  phone.served.set(`${BASE}/lorcana-en.json`, new TextEncoder().encode(JSON.stringify({
    model: 'milo1', generation, rows: ids.length, updatedAt: '2026-12-01', segments: [{ name, bytes: bytes.length, sha256: sha256(bytes) }],
  })));
  return name;
}
const start = () => assets.initScanAssets({ MODELS, CATALOGS: [], release: { base: BASE, model: 'milo1', segments, fits: async () => true } });
const names = () => [...phone.files.keys()].sort();
const until = async (done) => { for (let i = 0; i < 100 && !done(); i++) await new Promise(ok => setTimeout(ok, 10)); };

// First here: only before the first start does the app not know yet where its list is.
test('a scan page opened while the app still starts gets the whole list', async () => {
  const list = `${BASE}/catalogs.json`;
  await assets.loadReleaseIndex();
  assert.equal(assets.getSnapshot(), null, 'nothing to offer yet');
  await start();                               // GitHub answers with an error
  await assets.loadReleaseIndex();
  assert.deepEqual(assets.getSnapshot().catalogs, []);
  phone.served.set(list, new TextEncoder().encode(JSON.stringify({
    catalogs: [{ game: 'riftbound', lang: 'English', model: 'milo1', bytes: 5, updatedAt: '2026-12-21' }],
  })));
  await assets.loadReleaseIndex();             // the page is opened again
  assert.deepEqual(assets.getSnapshot().catalogs.map(c => c.game), ['riftbound']);

  const later = await vite.ssrLoadModule('/src/device/scanAssets.js?another-launch');
  await later.loadReleaseIndex();
  await later.initScanAssets({ MODELS, CATALOGS: [], release: { base: BASE, model: 'milo1', segments, fits: async () => true } });
  await until(() => later.getSnapshot().catalogs.length);
  assert.deepEqual(later.getSnapshot().catalogs.map(c => c.game), ['riftbound'], 'without the page being opened again');
});

test('scan data is downloaded, checked and read back, and what was cut off is cleared away', async () => {
  phone.files.set('NOCLOUD/scan/model.onnx.part', new Uint8Array(9));   // the app was closed mid-download
  phone.files.set('DATA/scan/model.onnx', model);                      // where 1.9.0 put it
  await start();
  assert.deepEqual(names(), ['NOCLOUD/scan/model.onnx'], 'moved out of the backed-up folder, and no .part left');

  phone.files.clear();
  await start();
  phone.served.set(HF, model);
  publish('one', ['lorcana-a', 'lorcana-b']);
  await assets.downloadForGame('lorcana');
  assert.deepEqual(names(), ['NOCLOUD/scan/bindarr-lorcana-en.json', 'NOCLOUD/scan/lorcana-en-one.seg', 'NOCLOUD/scan/model.onnx']);
  assert.ok(assets.modelsReady() && assets.catalogReady('lorcana'));
  const cat = await assets.loadCatalog('lorcana');
  assert.deepEqual([cat.ids, cat.n, cat.local], [['lorcana-a', 'lorcana-b'], 2, true]);
});

test('a damaged download leaves the catalog that was there', async () => {
  publish('two', ['lorcana-c'], { damaged: true });
  await assert.rejects(assets.downloadForGame('lorcana'), /damaged/);
  assert.ok(!names().some(n => n.includes('two')), 'neither the file nor its .part stays');
  assert.deepEqual((await assets.loadCatalog('lorcana')).ids, ['lorcana-a', 'lorcana-b']);
});

test('the update holds off a download while it runs, and drops the old files', async () => {
  publish('two', ['lorcana-c']);
  const running = assets.updateReleases({ force: true });
  assert.ok(assets.getSnapshot().busy, 'busy before the manifest has even arrived');
  await assets.downloadForGame('lorcana');     // does nothing beside it
  assert.equal(await running, true);
  assert.equal(assets.getSnapshot().busy, null);
  assert.deepEqual(names(), ['NOCLOUD/scan/bindarr-lorcana-en.json', 'NOCLOUD/scan/lorcana-en-two.seg', 'NOCLOUD/scan/model.onnx']);
});

test('removing the last game takes the models with it', async () => {
  await assets.removeGame('lorcana');
  assert.deepEqual(names(), []);
  assert.equal(assets.catalogReady('lorcana'), false);
});

test('the runtime answers fetch from the backend, as the one device account', async () => {
  localStorage.setItem('bindarr_mode', 'device');
  const runtime = await vite.ssrLoadModule('/src/device/runtime.js');
  const { seen } = await vite.ssrLoadModule('/src/utils/fakeBackend.js');
  const res = await runtime.deviceFetch('/api/notes', { headers: { Authorization: 'Bearer from-a-server' } });
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(seen.requests[0].headers.authorization, 'Bearer device-token');

  // With no scan data the photo is dropped: the backend could not read it.
  await runtime.deviceFetch('/api/scan-match', { method: 'post', body: JSON.stringify({ image: 'data:x', game: 'mtg' }) });
  assert.deepEqual(JSON.parse(seen.requests[1].body), { game: 'mtg' });

  const stop = new AbortController();
  const aborted = runtime.deviceFetch('/api/notes', { signal: stop.signal });
  stop.abort();
  await assert.rejects(aborted, { name: 'AbortError' });

  assert.equal(await runtime.databaseBytes(), 3 * 4096);
  await runtime.stopDevice();
  assert.equal(seen.stopped, 1);
});
