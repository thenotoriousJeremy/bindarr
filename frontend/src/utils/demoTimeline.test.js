import test from 'node:test';
import assert from 'node:assert';
import { demoTimeline } from '../demo/timeline.js';

test('the demo timeline ends on the demo Net Worth and its change adds up', () => {
  const t = demoTimeline([{ value: 50 }, { value: 80 }, { value: 100 }], 200, Date.UTC(2026, 11, 22));
  assert.deepStrictEqual(t.points.map(p => p.value), [100, 160, 200]);
  assert.strictEqual(t.points[2].at, '2026-12-22T00:00:00.000Z');
  assert.strictEqual(t.change.price, t.points[2].value - t.points[0].value);
});
