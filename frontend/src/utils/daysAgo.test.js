import test from 'node:test';
import assert from 'node:assert/strict';
import { daysAgo } from './daysAgo.js';

test('days are the calendar\'s, not 24 hours', () => {
  const now = new Date(2026, 2, 30, 0, 30); // half past midnight, a day after Europe's clocks changed
  assert.equal(daysAgo(new Date(2026, 2, 30, 0, 5), 'en', now), 'today');
  assert.equal(daysAgo(new Date(2026, 2, 29, 23, 50), 'en', now), 'yesterday');
  assert.equal(daysAgo(new Date(2026, 2, 27, 1, 0), 'en', now), '3 days ago');
  assert.equal(daysAgo(new Date(2026, 2, 29, 12, 0).toISOString(), 'de', now), 'gestern');
});
