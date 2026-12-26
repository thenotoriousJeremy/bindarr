// Test-only (scannerHooks.test.js): stands in for cardDetector.js, answering every frame with
// "no card" and counting how often it is asked.
export const DETECT_W = 480;
export let asked = 0;
export function requestDetect(canvas, onResult) {
  asked += 1;
  setTimeout(() => onResult({ detected: false }), 5);
  return true;
}
export function stopDetect() {}
export const smoothQuad = (prev, next) => next;
export const meanCornerDrift = () => 0;
