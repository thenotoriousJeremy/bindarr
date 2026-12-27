// The demo's Home (demo/stats.js): one game's numbers are of its cards alone, and
// they add up to those of all games.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { demoStats } from '../demo/stats.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`../demo/fixtures/${name}.json`, import.meta.url)));
const sample = { collection: fixture('collection'), sets: fixture('sets'), history: fixture('stats_history') };
const ask = (path, params = {}) => demoStats(`/api/stats${path}`, new URLSearchParams(params), sample);
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.02, `${a} is not ${b}`);

test('the demo\'s numbers of one game are of its cards alone, and add up', () => {
  const all = ask('');
  const parts = ['pokemon', 'mtg', 'riftbound'].map(game => ask('', { game }));
  for (const of of [s => s.totalCards, s => s.totalValue, s => s.totalSpent, s => s.unsortedCount]) near(parts.reduce((n, p) => n + of(p.summary), 0), of(all.summary));
  assert.equal(all.summary.totalCards, 95);
  assert.ok(parts[1].topValuable.every(card => card.game === 'mtg') && parts[1].recentAdditions.length === 6);
  assert.deepEqual(ask('', { game: 'lorcana' }).summary.totalCards, 0);

  const { games } = ask('/games', { games: 'pokemon,mtg,lorcana,riftbound' });
  assert.deepEqual(games.map(g => [g.game, g.cards]).sort(), [['mtg', 12], ['pokemon', 12], ['riftbound', 71]]);
  near(games.reduce((n, g) => n + g.value, 0), all.summary.totalValue);
  near(games.reduce((n, g) => n + g.change, 0), ask('/history', { detail: 1 }).change.price);
  assert.deepEqual(ask('/todo').unsorted.count, all.summary.unsortedCount);
  const [admin] = fixture('admin_users');
  assert.equal(admin.total_cards, all.summary.totalCards);
  near(admin.total_value, all.summary.totalValue);
  near(ask('/networth').byGame.mtg.value, parts[1].summary.totalValue);
});

test('its sets have their real sizes', () => {
  const { sets } = demoStats('/api/set-completion/started', new URLSearchParams({ game: 'mtg' }), sample);
  assert.ok(sets.length > 0 && sets.every(s => s.game === 'mtg' && s.pictures.length > 0 && s.totalCards > 0));
  const sizes = Object.fromEntries(ask('', { game: 'pokemon' }).setProgress.map(s => [s.setName, s.totalCards]));
  assert.equal(sizes.Fossil, 62);
  assert.ok(!Object.values(sizes).includes(150));
});
