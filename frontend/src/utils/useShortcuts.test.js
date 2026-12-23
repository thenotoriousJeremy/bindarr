import test from 'node:test';
import assert from 'node:assert/strict';
import { shortcutOf } from './useShortcuts.js';

const press = (key, more = {}) => shortcutOf({ key, target: { closest: () => null }, ...more });

test('a, the numbers and ? are shortcuts', () => {
  assert.deepEqual(press('a'), { what: 'add' });
  assert.deepEqual(press('A', { shiftKey: true }), { what: 'add' });
  assert.deepEqual(press('1'), { what: 'tab', n: 0 });
  assert.deepEqual(press('8'), { what: 'tab', n: 7 });
  assert.deepEqual(press('?', { shiftKey: true }), { what: 'list' });
  for (const key of ['0', 'b', 'Enter', '/']) assert.equal(press(key), null, key);
});

test('not while something is typed, in a menu, held down, or with another key', () => {
  assert.equal(press('a', { target: { closest: (what) => what.includes('textarea') } }), null, 'in a field');
  assert.equal(press('1', { target: { closest: (what) => what.includes('[role="menu"]') } }), null, 'in a menu, which finds its entries by letter');
  for (const more of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { repeat: true }, { defaultPrevented: true }, { isComposing: true }]) {
    assert.equal(press('a', more), null, Object.keys(more)[0]);
  }
});
