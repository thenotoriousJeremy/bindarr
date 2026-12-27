// The demo's search box. No server knows every card here, so what it finds is the
// sample collection, searched in the page the way it is without a connection
// (utils/finderOffline.js), and in Riftbound every card of Origins too (origins.js).
import { compareNumbers } from '../../../shared/cardFind.mjs';
import { compileFilter } from '../../../shared/scryfallQuery.mjs';
import { openOffline } from '../utils/finderOffline.js';
import { LANGUAGES } from '../utils/languages.js';
import { copiesOf } from './origins.js';

const ORDERS = {
  name: (a, b) => a.card.name.localeCompare(b.card.name),
  cheap: (a, b) => a.card.price_trend - b.card.price_trend,
  dear: (a, b) => b.card.price_trend - a.card.price_trend,
};
// One set's, as the server has them: the best name first, then by number.
const inOrder = (a, b) => a.rank - b.rank || compareNumbers(a.card.number, b.card.number);

// Whether a filter is about the copies somebody has, which no other card can fit.
const OF_COPIES = ['st', 'cond', 'fin', 'loc', 'tag', 'grade'];
function isOfCopies({ k, val }) {
  if (k !== 'syntax') return OF_COPIES.includes(k);
  try { return !compileFilter(val, { languages: LANGUAGES }); } catch { return true; }
}

// What a line finds: `own`, the answer about one's own copies, and `cards`, those of the
// whole set in Riftbound.
function look(q, game, { collection, locations, origins }) {
  const own = { ...openOffline(collection, { game, locations }).find(q, { have: collection.length }), offline: false };
  if (game !== 'riftbound') return { own, cards: [] };
  own.have.rows.sort(inOrder);
  const all = openOffline(origins.map(card => ({ ...card, card_id: card.id })), { game, locations }).find(q, { have: origins.length });
  if (!all.have.rows.length || all.chips.some(isOfCopies)) return { own, cards: [] };
  const cards = all.have.rows.sort(inOrder).map(({ card }) => {
    const { rows, count } = copiesOf(card, collection);
    return { card, have: count, entries: rows.map(row => row.entry_id), want: null };
  });
  // A word the set knows can be one the collection only knew something like.
  const have = own.fix?.to === all.fix?.to ? own.have : { copies: 0, cards: 0, rows: [] };
  return { own: { ...own, words: all.words, chips: all.chips, fix: all.fix, inside: all.inside, have }, cards };
}

// While typing: the first of one's own copies, then other cards.
function typed(q, game, sample, { have, others }) {
  const { own, cards } = look(q, game, sample);
  const rows = own.have.rows.slice(0, have);
  const rest = cards.filter(({ card }) => !rows.some(stack => stack.card.id === card.id));
  return { ...own, have: { ...own.have, rows }, cards: { total: cards.length, more: false, rows: rest.slice(0, others) } };
}

// The results page: every card a line finds, or only one's own copies.
function results(query, sample) {
  const { own, cards } = look(query.get('q') || '', query.get('game'), sample);
  const { rows: stacks, copies, cards: mine } = own.have;
  const answer = { ...own, unit: 'cards', facets: null, totals: { all: Math.max(mine, cards.length), mine: stacks.length, cards: mine, copies, wanted: 0 } };
  if (query.get('scope') === 'wanted') return { ...answer, scope: 'wanted', rows: [], total: 0 };
  const scope = cards.length && query.get('scope') !== 'mine' ? 'all' : 'mine';
  const found = scope === 'all' ? cards : stacks;
  const order = ORDERS[query.get('sort')];
  const from = Number(query.get('offset')) || 0;
  return { ...answer, scope, rows: (order ? [...found].sort(order) : found).slice(from, from + (Number(query.get('limit')) || found.length)), total: found.length };
}

// The answer to a GET of /api/find or below it, or null, and in Riftbound of /api/search.
// `sample` has the demo's `collection` and `locations`, and `origins` for Riftbound.
export function demoFind(path, query, sample) {
  const q = query.get('q') || '';
  const game = query.get('game');
  const games = (query.get('games') || '').split(',');
  if (path === '/api/find') return typed(q, game, sample, game === 'riftbound' ? { have: 3, others: 8 } : { have: 8, others: 0 });
  if (path === '/api/find/every') return { answers: games.map(one => typed(q, one, sample, { have: 3, others: 3 })) };
  if (path === '/api/find/elsewhere') {
    return { games: games.map((one) => { const { own, cards } = look(q, one, sample); return { game: one, cards: Math.max(own.have.cards, cards.length) }; }).filter(x => x.cards) };
  }
  if (path === '/api/find/all') return results(query, sample);
  if (path !== '/api/search') return null;
  const { cards } = look(query.get('name') || '', game, sample);
  return cards.filter(row => row.have || query.get('scope') !== 'collection').map(({ card, have }) => ({ ...card, owned_qty: have }));
}
