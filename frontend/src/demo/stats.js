// The demo's numbers, worked out from the sample collection as the server works out real
// ones (backend/src/routes/stats.js), so that they can be asked for one game too.
import { demoTimeline } from './timeline.js';

const cents = (n) => Math.round(n * 100) / 100;
const total = (cards, amount) => cards.reduce((sum, card) => sum + card.quantity * amount(card), 0);
const worth = (card) => card.price_trend || 0;
const most = (key) => (a, b) => (b[key] || 0) - (a[key] || 0);

function grouped(cards, keyOf) {
  const groups = new Map();
  for (const card of cards) groups.set(keyOf(card), [...(groups.get(keyOf(card)) || []), card]);
  return [...groups];
}

// How many cards there are under each name `namesOf` gives a card.
function counted(cards, namesOf) {
  const each = cards.flatMap(card => namesOf(card).map(name => ({ ...card, name })));
  return grouped(each, x => x.name).map(([name, group]) => ({ name, value: total(group, () => 1) })).sort(most('value'));
}

function dashboard(cards, sets) {
  const value = cents(total(cards, worth));
  const spent = cents(total(cards, card => card.purchase_price || 0));
  const totalCards = total(cards, () => 1);
  const bySet = grouped(cards, card => card.set_id).map(([id, group]) => ({
    id, name: group[0].set_name, game: group[0].game, count: total(group, () => 1), value: cents(total(group, worth)), owned: new Set(group.map(c => c.number)).size,
  }));
  const sizeOf = ({ id, name, game }) => (sets.find(s => s.game === game && [id, `mtg-${id}`].includes(s.id)) || sets.find(s => s.game === game && s.name === name))?.printed_total;
  const known = cards.filter(card => card.purchase_price > 0);
  const progress = bySet.filter(sizeOf).map(set => ({
    game: set.game, lang: 'en', setId: set.id, setName: set.name, ownedUnique: set.owned, totalCards: sizeOf(set), percent: Math.round((set.owned / sizeOf(set)) * 1000) / 10,
    pictures: cards.filter(card => card.set_id === set.id && card.image_url).sort(most('price_trend')).slice(0, 3).map(card => card.image_url),
  })).sort(most('percent'));
  return {
    summary: {
      setCount: bySet.length, paid: { cards: total(known, () => 1), worth: cents(total(known, worth)), gain: cents(total(known, worth) - spent) },
      valueCurrency: 'USD', totalCards, uniqueCards: cards.length, totalValue: value, totalSpent: spent,
      roi: { abs: cents(value - spent), pct: spent ? cents(((value - spent) / spent) * 100) : null },
      avgCardValue: totalCards ? cents(value / totalCards) : 0,
      unsortedCount: total(cards.filter(card => !card.location_id), () => 1),
    },
    types: counted(cards, card => (card.types?.length ? card.types : ['Colorless'])),
    rarities: counted(cards, card => [card.rarity]),
    sets: [...bySet].sort(most('value')).slice(0, 8),
    topValuable: [...cards].sort(most('price_trend')).slice(0, 6),
    recentAdditions: [...cards].sort((a, b) => b.added_at.localeCompare(a.added_at)).slice(0, 6),
    setProgress: progress.slice(0, 4),
    progress,
  };
}

// The answer to a GET of /api/stats or below it, or null. `sample` has the demo's
// `collection`, `sets`, `notes` and captured `history`.
export function demoStats(path, query, { collection, sets, notes, history }) {
  const asked = (query.get('game') || query.get('games') || '').split(',').filter(Boolean);
  const cards = collection.filter(card => !asked.length || asked.includes(card.game));
  const timeline = (some) => demoTimeline(history, cents(total(some, worth)));
  const games = grouped(cards, card => card.game).map(([game, own]) => ({
    game, cards: total(own, () => 1), value: cents(total(own, worth)), change: timeline(own).change.price, unsorted: total(own.filter(card => !card.location_id), () => 1),
  })).sort(most('value'));
  if (path === '/api/stats') return dashboard(cards, sets);
  if (path === '/api/set-completion/started') return { sets: dashboard(cards, sets).progress };
  if (path === '/api/stats/todo') {
    const loose = cards.filter(card => !card.location_id);
    const since = loose.map(card => card.added_at).sort()[0];
    return { unsorted: { count: total(loose, () => 1), since: since ? new Date(since).toISOString() : null }, offers: { count: 0, latest: null }, movers: { count: 0, cards: [] } };
  }
  if (path === '/api/stats/waiting') return { offers: 0, notes: notes.length };
  if (path === '/api/stats/history') return timeline(cards);
  if (path === '/api/stats/games') return { games, currency: 'USD' };
  if (path === '/api/stats/networth') return { byGame: Object.fromEntries(games.map(g => [g.game, g])), currency: 'USD' };
  return null;
}
