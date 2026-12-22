import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

test('a binder is offered pockets or sorting, one of them checked', async () => {
  const renderer = await startRenderer();
  try {
    const { default: SortChoice } = await renderer.load('/src/components/storage/SortChoice.jsx');
    const radios = (value) => renderer.render(SortChoice, { value, onChange() {} })
      .match(/<input[^>]*type="radio"[^>]*>/g).map(i => i.includes('checked'));
    assert.deepEqual(radios([]), [true, false], 'no rules: keep pockets');
    assert.deepEqual(radios([{ id: '1', by: 'name', dir: 'asc' }]), [false, true], 'rules: sorts itself');
  } finally {
    await renderer.close();
  }
});
