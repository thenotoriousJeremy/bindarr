// The live detector, run by native ONNX Runtime in the app (native-detector/).
//
// In the WebView the corner model runs on one wasm thread: the app's WebView is
// never cross-origin isolated, so wasm gets no threads, and wasm costs about twice
// native code on the same core besides — ~150 ms a frame on a phone. The plugin
// runs the same model on the phone's real cores and picks its fastest engine on
// first load. Everything after inference (the gate, corner order, focus score, card
// signature) is detectResult.js, the same code the wasm worker uses.
//
// Only the app has the plugin. On the web, or in an app build that predates it,
// nativeDetectorAvailable() is false and cardDetector keeps the wasm worker.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { cornerResult, SHARPNESS_GATE } from './detectResult.js';

const NativeDetector = registerPlugin('NativeDetector');

// Which engine the plugin uses: 'auto' (default: time them all on this phone, keep
// the fastest), or one of 'cpu', 'xnnpack' (Android), 'coreml' (iOS) to compare
// them by hand. Set from the WebView console; the scanner's debug row names the
// engine that actually ran.
export const ENGINE_KEY = 'bindarr.nativeDetectorEngine';

export function nativeDetectorAvailable() {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('NativeDetector');
  } catch {
    return false;
  }
}

function chosenEngine() {
  try { return localStorage.getItem(ENGINE_KEY) || 'auto'; } catch { return 'auto'; }
}

// A cheap identity for the model bytes, so a scanner reopen does not push the
// same ~4 MB across the bridge again, but a model swap (or an engine override)
// does reload. Size plus FNV-1a over a strided sample: it only has to tell the
// models this app has ever shipped apart, not resist anyone.
export function modelTag(bytes, engine = 'auto') {
  let h = 0x811c9dc5;
  const step = Math.max(1, Math.floor(bytes.length / 4096));
  for (let i = 0; i < bytes.length; i += step) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${bytes.length}-${h.toString(16)}-${engine}`;
}

// Base64 without building a giant binary string on the main thread: the reader
// encodes natively, off the JS heap's hot path.
function base64Of(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
    r.onerror = () => reject(r.error || new Error('could not read the frame'));
    r.readAsDataURL(blob);
  });
}

// JPEG, not raw RGBA: the bridge carries JSON strings, and a JPEG of a few dozen KB is
// far cheaper to encode, send and decode than ~800 KB of base64'd pixels.
//
// toDataURL, and not toBlob with a FileReader. toBlob looks like the one that keeps off
// the main thread, and in Chromium it does not: it encodes a JPEG on the main thread as
// well, a row at a time and only while that thread is idle, and on Android it waits up to
// four seconds for that before it goes ahead (canvas_async_blob_creator.cc). The encode is
// a few ms at 384x384, and this way it takes just those. In desktop Chrome at a quarter of
// its speed, with the page a little busy, it took what a frame costs besides the model from
// 17 ms to 8, and for the slowest tenth from 34 to 10. The bytes are the same.
export function jpegBase64(canvas) {
  const url = canvas.toDataURL('image/jpeg', 0.92);
  return url.slice(url.indexOf(',') + 1);
}

let ready = null;

// How long the scanner stays closed before the model is let go of. Longer than a look at a
// card in the collection and back, which should not wait for a load.
export const RELEASE_AFTER_MS = 2 * 60 * 1000;

// `release` runs once `after` has passed with no cancel().
export function createIdleRelease(release, after = RELEASE_AFTER_MS) {
  let timer = null;
  const cancel = () => clearTimeout(timer);
  return { cancel, later: () => { cancel(); timer = setTimeout(release, after); } };
}

// The session and its memory would otherwise stay for as long as the app runs. An app
// build without release() rejects, and keeps it.
const idle = createIdleRelease(() => {
  ready = null;
  NativeDetector.release().catch(() => {});
});
export const releaseNativeDetectorLater = () => { if (ready) idle.later(); };

// Resolves with the engine name once the plugin holds the model. getModel is
// cardDetector's model fetch (server, cache, or device-mode download).
export function loadNativeDetector(getModel) {
  idle.cancel();
  if (!ready) {
    ready = (async () => {
      const bytes = new Uint8Array(await getModel());
      const engine = chosenEngine();
      const tag = modelTag(bytes, engine);
      const st = await NativeDetector.status();
      if (st?.tag === tag && st.engine) return st.engine;
      const res = await NativeDetector.load({ model: await base64Of(new Blob([bytes])), tag, ep: engine });
      const errors = res.errors && Object.keys(res.errors).length ? ` (unavailable: ${JSON.stringify(res.errors)})` : '';
      console.log(`[nativeDetector] ${res.engine} ready in ${res.loadMs}ms, per-run timings ${JSON.stringify(res.timings)}${errors}`);
      return res.engine;
    })().catch((err) => {
      ready = null;   // retried on the next scanner open
      throw err;
    });
  }
  return ready;
}

// The pixels behind a detection, for the focus score and card signature. Only a
// frame that passed the gate has those, so a frame with no card in view skips the
// ~590 KB readback entirely (MOB-10). Read after the answer, not before: the
// scanner draws its next frame into this canvas only once this one has been
// answered (cardDetector), so it still holds the frame that was sent.
export function readPixelsIfDetected(out, canvas) {
  if (!(out && (out.sharpness ?? 1) > SHARPNESS_GATE)) return null;
  return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
}

// One frame. The canvas is the scanner's 384x384 framed crop.
export async function detectNative(canvas, seq, engine) {
  const w = canvas.width, h = canvas.height;
  const out = await NativeDetector.detect({ image: jpegBase64(canvas) });
  const rgba = readPixelsIfDetected(out, canvas);
  return {
    ...cornerResult({ seq, engine, runMs: out.runMs, corners: out.corners, score: out.sharpness, rgba, w, h }),
    prepMs: out.prepMs,
  };
}
