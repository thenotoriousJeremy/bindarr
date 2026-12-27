// What the deck overview says of each deck beyond its row (pictures, worth, what is
// short and where it is kept), and what a pasted list would be as a deck. Read in a
// fixed number of queries, however many decks there are.
const db = require('../db');
const games = require('./games');
const { loadRules } = require('./deckRules');
const { planDecks } = require('./deckAllocation');
const { compartmentLabel } = require('./compartmentSort');

const CARD_COLUMNS = `cc.name, cc.printed_name, cc.oracle_id, cc.oracle_text, cc.supertype, cc.subtypes, cc.attributes,
  cc.types, cc.color_identity, cc.number, cc.set_name, cc.image_url, cc.price_trend, cc.price_currency, cc.game AS card_game`;

// Adds `copies` of a card's price to a { currency: amount } total.
function addPrice(total, card, copies) {
  const price = Number(card.price_trend);
  if (!(price > 0) || !(copies > 0)) return;
  const currency = card.price_currency || 'USD';
  total[currency] = Math.round(((total[currency] || 0) + price * copies) * 100) / 100;
}

// One entry per card for the plan, with the copies of both boards together.
function byCard(rows) {
  const cards = new Map();
  for (const row of rows) {
    const card = cards.get(row.card_id);
    if (card) card.quantity += row.quantity;
    else cards.set(row.card_id, { ...row });
  }
  return [...cards.values()];
}

// Three of a deck's cards to show it by, the one in the middle second: its cover,
// else a commander, else the dearest.
function pictures(deck, rows) {
  const rank = (r) => (r.card_id === deck.cover_card_id ? 2 : r.is_commander ? 1 : 0);
  const seen = new Set();
  const top = [...rows]
    .sort((a, b) => rank(b) - rank(a) || (a.board === 'side') - (b.board === 'side') || (b.price_trend || 0) - (a.price_trend || 0))
    .filter(r => r.image_url && !seen.has(r.image_url) && seen.add(r.image_url))
    .slice(0, 3);
  if (top.length > 1) [top[0], top[1]] = [top[1], top[0]];
  return top.map(r => ({ id: r.card_id, name: r.printed_name || r.name, image_url: r.image_url, game: r.card_game }));
}

// The one place every copy the plan takes is kept, or null when they are spread out
// or not put away. `page` is the page or row where it is one, and `row` its English
// name, for an app older than `page`.
function placeOf(plan) {
  const copies = plan.flatMap(p => p.takes.map(t => t.copy));
  const [first] = copies;
  if (!first?.location_id || copies.some(c => c.location_id !== first.location_id)) return null;
  const oneRow = first.compartment_idx != null && copies.every(c => c.compartment_id === first.compartment_id);
  return {
    location_id: first.location_id,
    name: first.location_name,
    type: first.location_type,
    page: oneRow ? { idx: first.compartment_idx, label: first.compartment_label } : null,
    row: oneRow ? compartmentLabel({ label: first.compartment_label, idx: first.compartment_idx }, first.location_type) : null,
  };
}

function warningsOf(rules, deck, rows) {
  const game = deck.game || 'pokemon';
  const format = rules.rulesFor(game, deck.format).format;
  return rules.deckWarnings({
    game,
    format: deck.format,
    cards: rows,
    sideboard: rules.sideboardRule(games.get(game)?.deck?.sideboard, format),
  });
}

async function deckSummaries(decks, userId) {
  if (!decks.length) return [];
  const rules = await loadRules();
  const all = await db.all(`
    SELECT dc.deck_id, dc.card_id, dc.board, dc.quantity, dc.is_commander, ${CARD_COLUMNS}
      FROM deck_cards dc
      JOIN decks d ON d.id = dc.deck_id
      LEFT JOIN card_cache cc ON cc.id = dc.card_id
     WHERE d.user_id = ?
     ORDER BY dc.deck_id, dc.rowid
  `, [userId]);
  const rowsOf = new Map(decks.map(d => [d.id, []]));
  for (const row of all) rowsOf.get(row.deck_id)?.push(row);

  // A card the cache no longer knows cannot be looked for, as on the deck's page.
  const plans = await planDecks(decks.map(deck => ({
    ...deck,
    cards: byCard(rowsOf.get(deck.id).filter(r => r.name && r.quantity > 0)),
  })), userId);

  return decks.map((deck) => {
    const rows = rowsOf.get(deck.id);
    // Tokens kept in a Magic list are no part of the deck (#184). total_cards is the
    // main deck, the number its size rule and target are about; the sideboard is
    // counted apart.
    const inDeck = rows.filter(r => !rules.isOutsideDeck(r, deck.game || 'pokemon'));
    const main = inDeck.filter(r => r.board !== 'side');
    const count = (list) => list.reduce((n, r) => n + r.quantity, 0);
    const value = {};
    inDeck.forEach(r => addPrice(value, r, r.quantity));

    const plan = plans.get(deck.id);
    const outside = new Set(rows.filter(r => !inDeck.includes(r)).map(r => r.card_id));
    const counted = plan.filter(p => !outside.has(p.card.card_id));
    const short = {};
    counted.forEach(p => addPrice(short, p.card, p.need));

    return {
      ...deck,
      total_card_types: main.length,
      total_cards: count(main),
      side_cards: count(inDeck) - count(main),
      value,
      short_count: counted.reduce((n, p) => n + p.need, 0),
      short_value: short,
      rule_problems: rows.length ? warningsOf(rules, deck, rows.filter(r => r.name)).filter(w => !/^size_(exact|min)$/.test(w.code)).length : 0,
      place: placeOf(plan),
      pictures: pictures(deck, rows),
    };
  });
}

// `entries` as readList resolved them ({ cardId, quantity, board, commander }),
// planned as a deck that is not there yet.
async function previewList(entries, { game, anyPrinting, userId }) {
  const rules = await loadRules();
  const rows = await db.all(
    `SELECT cc.id AS card_id, ${CARD_COLUMNS} FROM card_cache cc WHERE cc.id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify([...new Set(entries.map(e => e.cardId))])]
  );
  const known = new Map(rows.map(r => [r.card_id, r]));
  const lines = entries.filter(e => known.has(e.cardId)).map(e => ({ ...known.get(e.cardId), quantity: e.quantity, board: e.board, commander: !!e.commander }));
  const deck = { id: 0, game, any_printing: anyPrinting, checked_out: 0, cards: byCard(lines.map(({ board: _board, commander: _commander, ...card }) => card)) };
  const plan = (await planDecks([deck], userId)).get(0);
  const free = new Map(plan.map(p => [p.card.card_id, p.card.quantity - p.need]));
  const value = {};
  const out = lines.map((line) => {
    // Lines of one card share its copies, the first line first.
    const have = Math.min(line.quantity, free.get(line.card_id));
    free.set(line.card_id, free.get(line.card_id) - have);
    const outside = rules.isOutsideDeck(line, game);
    if (!outside) addPrice(value, line, line.quantity - have);
    return {
      card_id: line.card_id,
      name: line.printed_name || line.name,
      set_name: line.set_name,
      number: line.number,
      quantity: line.quantity,
      board: line.board,
      commander: line.commander,
      have,
      outside,
    };
  });
  return { lines: out, missing_value: value };
}

module.exports = { deckSummaries, previewList };
