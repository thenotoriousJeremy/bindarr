// The scanner's hooks with their effects running, on a made-up camera and detector
// (fakeHooks.js): what a render cannot show.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installBrowserGlobals } from './renderHarness.js';
import { keepScreenOn } from './wakeLock.js';

installBrowserGlobals();
const listeners = () => {
  const on = new Map();
  return {
    addEventListener: (type, fn) => on.set(type, [...(on.get(type) || []), fn]),
    removeEventListener: (type, fn) => on.set(type, (on.get(type) || []).filter(f => f !== fn)),
    emit: (type) => (on.get(type) || []).forEach(fn => fn()),
  };
};
globalThis.document = { ...listeners(), visibilityState: 'visible', querySelector: () => ({}), createElement: () => ({}) };
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

let vite;
let hooks;
const cacheDir = mkdtempSync(join(tmpdir(), 'bindarr-hooks-'));
const here = (file) => fileURLToPath(new URL(file, import.meta.url));
before(async () => {
  const { createServer } = await import('vite');
  vite = await createServer({
    root: here('../..'), configFile: false, logLevel: 'silent', appType: 'custom', cacheDir,
    resolve: {
      alias: [
        { find: /^react$/, replacement: here('./fakeHooks.js') },
        { find: /^.*\/utils\/cardDetector$/, replacement: here('./fakeDetector.js') },
      ],
    },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  hooks = await vite.ssrLoadModule('/src/utils/fakeHooks.js');
});
after(async () => {
  await vite.close();
  rmSync(cacheDir, { recursive: true, force: true });
});

test('the detector looks at nothing while a photo cannot be taken, and starts again at once', async (t) => {
  const { useScanPipeline } = await vite.ssrLoadModule('/src/components/scanner/useScanPipeline.js');
  const detector = await vite.ssrLoadModule('/src/utils/fakeDetector.js');
  const video = { videoWidth: 640, readyState: 4 };
  const blocked = { current: false };
  const host = hooks.mountHook(() => useScanPipeline({
    cameraActive: true, autoScan: true, videoRef: { current: video }, buildFramedCanvas: () => ({}),
    handleCaptureRef: { current: null }, loadingRef: { current: false }, captureBlockedRef: blocked,
    timerMsRef: { current: 0 }, onCountRef: { current: null }, t: (k) => k,
  }));
  t.after(() => host.unmount());   // a failure must not leave the loop running
  host.render();
  await sleep(700);
  assert.ok(detector.asked > 2, 'it looks while the camera is uncovered');
  blocked.current = true;
  host.render();
  await sleep(250);             // the look already under way, and the retry after it
  const before = detector.asked;
  await sleep(700);
  console.log("covered 700ms:", detector.asked - before); assert.equal(detector.asked, before, 'covered, nothing is looked at');
  blocked.current = false;
  host.render();
  await sleep(40);              // less than the idle retry
  assert.ok(detector.asked > before, 'uncovered, the next look is at once');
});

// A camera whose track can end by itself.
function camera(opened) {
  return async () => {
    const track = { ...listeners(), stopped: false, getSettings: () => ({ deviceId: 'a' }), stop() { this.stopped = true; } };
    opened.push(track);
    return { getVideoTracks: () => [track], getTracks: () => [track] };
  };
}

test('a camera that ends by itself is opened again, and explained if it ends again', async () => {
  const { useCameraStream } = await vite.ssrLoadModule('/src/components/scanner/useCameraStream.js');
  const opened = [];
  globalThis.isSecureContext = true;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: camera(opened) } } });
  const host = hooks.mountHook(() => useCameraStream({ showToast: () => {}, t: (k) => k, onBeforeOpen: () => {} }));
  await host.render().startCamera();
  assert.equal(host.render().cameraLive, true);

  opened[0].emit('ended');
  await sleep(10);
  assert.equal(opened.length, 2, 'the camera is opened again');
  assert.equal(host.render().cameraActive, true);

  opened[1].emit('ended');
  await sleep(10);
  const state = host.render();
  assert.equal(opened.length, 2, 'not over and over');
  assert.equal(state.cameraActive, false);
  assert.equal(state.cameraErrorKey, 'scan.errCameraLost');
  host.unmount();
});

test('the screen is kept on until told otherwise, and again after the page returns', async () => {
  const locks = [];
  const nav = { wakeLock: { request: async () => {
    const lock = { released: false, async release() { this.released = true; } };
    locks.push(lock);
    return lock;
  } } };
  const doc = { ...listeners(), visibilityState: 'visible' };
  const release = keepScreenOn(nav, doc);
  await sleep(0);
  assert.equal(locks.length, 1);
  locks[0].released = true;     // the browser lets go of it as the page is hidden
  doc.visibilityState = 'hidden';
  doc.emit('visibilitychange');
  doc.visibilityState = 'visible';
  doc.emit('visibilitychange');
  await sleep(0);
  assert.equal(locks.length, 2);
  release();
  assert.equal(locks[1].released, true);
  doc.emit('visibilitychange');
  await sleep(0);
  assert.equal(locks.length, 2);
  keepScreenOn({}, doc)();      // a browser without it
});
