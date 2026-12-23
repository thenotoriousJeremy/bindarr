import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createFramePacer, DETECT_IDLE_MS, DETECT_INTERVAL_MS, STALLED_MS } from './framePacer.js';

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
afterEach(() => mock.timers.reset());
const wait = (ms) => mock.timers.tick(ms);

// A camera that shows a frame when told to. `taken` is the number of each frame looked at.
function scanner({ tellsFrames = true } = {}) {
  const asked = new Map();
  let shown = 1;
  let id = 0;
  const video = tellsFrames ? {
    requestVideoFrameCallback: (fn) => { asked.set(++id, fn); return id; },
    cancelVideoFrameCallback: (n) => { asked.delete(n); },
  } : {};
  const s = {
    taken: [],
    asked,
    ready: true,
    show() { shown += 1; const due = [...asked.values()]; asked.clear(); due.forEach(fn => fn()); },
  };
  s.pacer = createFramePacer(() => video, () => { if (s.ready) s.taken.push(shown); return s.ready; });
  return s;
}

test('a frame that came during a detection is looked at once that one is answered', () => {
  const s = scanner();
  s.pacer.lookIn(400);
  wait(400);
  assert.deepEqual(s.taken, [1]);
  s.show();
  assert.deepEqual(s.taken, [1], 'one detection at a time');
  s.pacer.answered();
  wait(1);
  // The regression: this waited for a third frame, a whole camera frame of doing nothing.
  assert.deepEqual(s.taken, [1, 2]);
});

test('of several that came, the newest is looked at', () => {
  const s = scanner();
  s.pacer.lookIn(0);
  wait(1);
  s.show(); s.show(); s.show();
  s.pacer.answered();
  wait(1);
  assert.deepEqual(s.taken, [1, 4]);
});

test('no frame is looked at twice: an answer that beats the camera waits for it', () => {
  const s = scanner();
  s.pacer.lookIn(0);
  wait(1);
  s.pacer.answered();
  wait(STALLED_MS - 1);
  assert.deepEqual(s.taken, [1]);
  s.show();
  assert.deepEqual(s.taken, [1, 2], 'and then takes it the moment it is there');
});

test('a camera that stops showing frames is looked at again all the same', () => {
  const s = scanner();
  s.pacer.lookIn(0);
  wait(1);
  s.pacer.answered();
  wait(STALLED_MS);
  assert.deepEqual(s.taken, [1, 1]);
  s.pacer.answered();
  s.show();
  assert.deepEqual(s.taken, [1, 1, 2], 'and at its own pace once it goes on');
});

test('a browser that cannot say when a frame came is paced by the answers', () => {
  const s = scanner({ tellsFrames: false });
  s.pacer.lookIn(0);
  wait(1);
  wait(1000);
  assert.deepEqual(s.taken, [1], 'nothing before the answer');
  s.pacer.answered();
  wait(DETECT_INTERVAL_MS);
  assert.deepEqual(s.taken, [1, 1]);
});

test('with nothing to detect yet it asks again, slowly', () => {
  const s = scanner();
  s.ready = false;
  s.pacer.lookIn(0);
  wait(1);
  assert.equal(s.asked.size, 0);
  s.ready = true;
  wait(DETECT_IDLE_MS - 1);
  assert.deepEqual(s.taken, []);
  wait(1);
  assert.deepEqual(s.taken, [1]);
});

test('stopped, nothing is looked at any more', () => {
  const s = scanner();
  s.pacer.lookIn(0);
  wait(1);
  s.pacer.stop();
  assert.equal(s.asked.size, 0, 'the camera is no longer asked');
  s.show();
  s.pacer.answered();   // the answer that was still on its way
  wait(5000);
  assert.deepEqual(s.taken, [1]);
});
