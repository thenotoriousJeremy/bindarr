import test from 'node:test';
import assert from 'node:assert';
import { readTimeline, changeSince, shortDay } from './valueTimeline.js';

test('reads the detailed answer, an old server\'s bare array, and nothing', () => {
  const detail = { points: [{ at: '2026-12-01T00:00:00Z', value: 1 }], change: null, recordedSince: null };
  assert.strictEqual(readTimeline(detail), detail);
  const old = readTimeline([{ date: 'Mon', value: 2 }]);
  assert.deepStrictEqual(old.points, [{ at: 0, value: 2, label: 'Mon' }]);
  assert.strictEqual(old.change, null);
  assert.strictEqual(old.recordedSince, undefined);
  assert.strictEqual(readTimeline(null), null);
});

test('says since when only if recording began inside the range', () => {
  const points = [{ at: '2026-12-01T00:00:00.000Z' }];
  assert.strictEqual(changeSince({ points, recordedSince: '2026-12-19T00:00:00.000Z' }), '2026-12-19T00:00:00.000Z');
  assert.strictEqual(changeSince({ points, recordedSince: '2026-10-19T00:00:00.000Z' }), null);
  assert.strictEqual(changeSince({ points, recordedSince: null }), null);
});

test('names the year only when it differs', () => {
  const now = new Date(2026, 11, 22);
  assert.strictEqual(shortDay(new Date(2026, 11, 19, 12), 'en-GB', now), '19 Dec');
  assert.match(shortDay(new Date(2025, 11, 19, 12), 'en-GB', now), /2025/);
});
