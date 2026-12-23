// Storage in the demo: what is in each container, and where a loose card would go. The
// server reads the sort order for that; here it is the next free slot.
import { takesGame } from '../utils/games.js';

export function demoLocations({ locations, collection }) {
  return locations.map(location => {
    const games = {};
    const worth = {};
    for (const card of collection.filter(c => c.location_id === location.id)) {
      games[card.game || 'pokemon'] = (games[card.game || 'pokemon'] || 0) + (card.quantity || 1);
      worth[card.price_currency || 'USD'] = (worth[card.price_currency || 'USD'] || 0) + (card.price_trend || 0) * (card.quantity || 1);
    }
    return { ...location, games, worth };
  });
}

function spotIn(location, collection) {
  const there = collection.filter(c => c.location_id === location.id && c.compartment_id);
  const last = there.sort((a, b) => a.compartment_id - b.compartment_id || a.position - b.position)[there.length - 1];
  if (!last) return { full: true };
  return { location_id: location.id, location_name: location.name, location_type: location.type, compartment_id: last.compartment_id,
    position: (Math.floor(last.position / 1000) + 1) * 1000, after: { name: last.name, image_url: last.image_url }, next_open: 'end' };
}

export function demoPutAway(path, { entry_ids: ids }, { locations, collection }) {
  const one = path.match(/(\d+)\/recommend$/);
  if (one) return spotIn(locations.find(l => l.id === Number(one[1])) || {}, collection);
  const cards = collection.filter(c => (ids ? ids.includes(c.entry_id) : !c.location_id)).map(entry => {
    const open = locations.filter(l => !l.locked && takesGame(l, entry.game || 'pokemon'));
    const spots = open.map(l => spotIn(l, collection)).filter(spot => !spot.full);
    return { entry, recommended: spots[0] || null, choices: open.map(l => l.id) };
  });
  return { cards, obvious: cards.filter(c => c.recommended).length };
}
