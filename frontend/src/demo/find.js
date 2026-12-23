// The demo's search box. No server knows every card here, so what it finds is the
// sample collection, searched in the page the way it is without a connection
// (utils/finderOffline.js).
import { openOffline } from '../utils/finderOffline.js';

// The answer to a GET of /api/find or below it, or null. `sample` has the demo's
// `collection` and `locations`.
export function demoFind(path, query, sample) {
  const q = query.get('q') || '';
  const open = (game) => openOffline(sample.collection, { game, locations: sample.locations });
  if (path === '/api/find') return { ...open(query.get('game')).find(q, { have: 8 }), offline: false };
  if (path === '/api/find/every') {
    return { answers: (query.get('games') || '').split(',').map(game => ({ ...open(game).find(q, { have: 3 }), offline: false })) };
  }
  if (path === '/api/find/elsewhere') {
    return { games: (query.get('games') || '').split(',').map(game => ({ game, cards: open(game).find(q).have.cards })).filter(x => x.cards) };
  }
  if (path !== '/api/find/all') return null;
  const answer = { ...open(query.get('game')).page(q), offline: false };
  return query.get('scope') === 'wanted' ? { ...answer, scope: 'wanted', rows: [], total: 0 } : answer;
}
