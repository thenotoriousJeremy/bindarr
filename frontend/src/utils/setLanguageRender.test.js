import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

test('a set rule offers card languages only where Pokémon cards can go', async () => {
  const renderer = await startRenderer();
  try {
    const { FilterBuilder } = await renderer.load('/src/components/SortFilterBuilder.jsx');
    const setsList = [{ id: 'base1', name: 'Base', game: 'pokemon' }];
    const value = [{ id: '1', field: 'set_name', operator: 'equals', value: 'Base' }];
    const offered = (game) => renderer.render(FilterBuilder, { value, setsList, game, onChange() {} }).includes('value="ja"');
    assert.equal(offered(undefined), true);
    assert.equal(offered('any'), true);
    assert.equal(offered('pokemon'), true);
    assert.equal(offered('mtg'), false);
  } finally {
    await renderer.close();
  }
});
