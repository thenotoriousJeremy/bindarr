// Preconstructed decks and Secret Lair drops (MTGJSON), into the collection or a deck.
//
// GET  /api/precons?q=&type=&set=&limit=   the deck index, filtered; `type` takes
//                                          any MTGJSON deck type, or 'secret-lair'
// GET  /api/precons/deck?file=<fileName>   one deck's card list, for a preview
// GET  /api/precons/worth?file=<fileName>  what it is worth today, and how many of its
//                                          cards the user has. Apart, because it may
//                                          have to look every card up first.
// POST /api/precons/import                 { file, mode, location_id?, deck_box?, deck_name? }
//      mode 'collection' adds every copy to the collection (optionally filed into
//      a storage location, or with deck_box into a new deck box), 'deck' builds a
//      deck from it, 'both' does both. The copies are one history batch, batch_id.
//
// Cards are resolved by their Scryfall id through scryfallApi — the same bulk
// identifier lookup the ManaBox import uses, 75 cards a request — and cached like
// any other lookup. A card that does not resolve is reported by name, never
// silently dropped.
const express = require('express');
const db = require('../db');
const mtgjsonApi = require('../mtgjsonApi');
const scryfallApi = require('../scryfallApi');
const languages = require('../utils/languages');
const { importLimiter, searchLimiter } = require('../middleware/auth');
const { placeCopies } = require('../utils/collectionHelpers');
const { rebalanceCompartments } = require('../utils/compartmentSort');
const { route } = require('../utils/route');
const { copyValue, valuationOf } = require('../utils/priceHelpers');
const { defaultPricePaid } = require('../utils/importPipeline');
const { newContainer } = require('../utils/importPlaces');
const { newBatchId, recordEvents } = require('../utils/collectionHistory');
const { fold } = require('../../../shared/cardFind.mjs');

const router = express.Router();

// Same ceiling as the file import (routes/importExport.js): every copy is a row
// written in one transaction. The largest MTGJSON boxes are a few hundred cards.
const MAX_PRECON_COPIES = 5000;
const SECRET_LAIR = 'secret-lair';
// Secret Lair is a deck type for the drops, but its Commander decks are filed as
// "Commander Deck" in set SLD, so the filter takes the sets as well.
const SECRET_LAIR_CODES = new Set(['SLD', 'SLC', 'SLU']);
const isSecretLair = (d) => d.type === 'Secret Lair Drop' || SECRET_LAIR_CODES.has(d.code);
// MTGJSON file names are letters, digits and underscores — some of the letters
// accented (DandânDeck_SLD) — and nothing else reaches a request path.
const FILE_NAME = /^[\p{L}\p{N}_-]{1,200}$/u;
const SCRYFALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function filterDecks(list, { q = '', type = '', set = '', limit = 100 } = {}) {
  // Every word, in the deck's name or its set's: "ixalan", "caverns blood", "dandan".
  const words = fold(q).split(/\s+/).filter(Boolean);
  const fits = (d) => {
    const text = fold(`${d.name} ${d.set_name || ''}`);
    return words.every(w => text.includes(w) || d.code.toLowerCase() === w);
  };
  const code = String(set).trim().toUpperCase();
  const out = (list || []).filter(d =>
    (!type || (type === SECRET_LAIR ? isSecretLair(d) : d.type === type))
    && (!code || d.code === code)
    && fits(d));
  // Newest first: the deck someone just opened is the one they are looking for.
  out.sort((a, b) => String(b.releaseDate || '').localeCompare(String(a.releaseDate || '')) || a.name.localeCompare(b.name));
  return { total: out.length, decks: out.slice(0, limit) };
}

function typeCounts(list) {
  const counts = new Map();
  for (const d of list || []) counts.set(d.type, (counts.get(d.type) || 0) + 1);
  return [
    { type: SECRET_LAIR, count: (list || []).filter(isSecretLair).length },
    ...[...counts].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
  ];
}

// Code -> name of Magic's sets, as far as they were ever listed.
async function setNames() {
  const rows = await db.all(`SELECT id, name FROM sets WHERE game = 'mtg'`);
  return new Map(rows.map(r => [r.id.replace(/^mtg-/, '').toUpperCase(), r.name]));
}

// How many copies are creatures, lands and the rest, or null where the file doesn't say.
function kindsOf(entries) {
  const kinds = { creatures: 0, spells: 0, lands: 0 };
  for (const e of entries) {
    if (!e.types) return null;
    kinds[e.types.includes('Land') ? 'lands' : e.types.includes('Creature') ? 'creatures' : 'spells'] += e.count;
  }
  return kinds;
}

// The card a deck is shown by: its commander, else the first that is no basic land.
const BASICS = new Set(['plains', 'island', 'swamp', 'mountain', 'forest', 'wastes']);
const isBasic = (name) => BASICS.has(String(name).toLowerCase().replace(/^snow-covered /, ''));
function coverOf(entries) {
  const e = entries.find(x => x.scryfallId && SCRYFALL_ID.test(x.scryfallId) && !isBasic(x.name));
  if (!e) return null;
  const id = e.scryfallId.toLowerCase();
  return { id: `mtg-${id}`, name: e.name, game: 'mtg', image_url: `https://cards.scryfall.io/normal/front/${id[0]}/${id[1]}/${id}.jpg` };
}

const printingOf = (e) => (e.isEtched ? 'Etched' : e.isFoil ? 'Holofoil' : 'Normal');

// The cached cards of these ids, by id.
async function cardsById(ids) {
  const rows = await db.all(`SELECT * FROM card_cache WHERE id IN (SELECT value FROM json_each(?))`, [JSON.stringify([...new Set(ids)])]);
  return new Map(rows.map(r => [r.id, r]));
}

// Every card a deck imports, one entry per board line.
function deckEntries(deck) {
  return mtgjsonApi.BOARDS.flatMap(board => (deck.boards[board] || []).map(c => ({
    ...c,
    board,
    // The existing import's rule for a quantity: a whole number, at least one.
    count: Math.max(1, parseInt(c.count, 10) || 1),
  })));
}

const upstreamError = (res, what) => res.status(502).json({ error: `Could not reach MTGJSON for ${what}. Try again later.` });

router.get('/', async (req, res) => {
  try {
    const { decks, meta } = await mtgjsonApi.listDecks();
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 100));
    const names = await setNames();
    const { total, decks: page } = filterDecks(decks.map(d => ({ ...d, set_name: names.get(d.code) || null })), {
      q: req.query.q || '', type: req.query.type || '', set: req.query.set || '', limit,
    });
    res.json({ total, decks: page, types: typeCounts(decks), version: (meta && meta.version) || null });
  } catch (error) {
    console.error('Listing MTGJSON precons failed:', error.message);
    upstreamError(res, 'the precon list');
  }
});

router.get('/deck', async (req, res) => {
  const file = String(req.query.file || '');
  if (!FILE_NAME.test(file)) return res.status(400).json({ error: 'A precon file name is required.' });
  try {
    const deck = await mtgjsonApi.getDeck(file);
    if (!deck) return res.status(404).json({ error: 'MTGJSON lists no such deck.' });
    const entries = deckEntries(deck);
    res.json({
      ...deck, set_name: (await setNames()).get(deck.code) || null, copies: entries.reduce((n, e) => n + e.count, 0),
      kinds: kindsOf(entries), cover: coverOf(entries),
    });
  } catch (error) {
    console.error(`Loading MTGJSON deck ${file} failed:`, error.message);
    upstreamError(res, 'this deck');
  }
});

// Card ids for the entries: card_cache first, then Scryfall's bulk lookup for the
// rest. Returns Map(entry -> card id); an entry missing from it did not resolve.
async function resolveEntries(entries) {
  const key = (e) => (e.scryfallId && SCRYFALL_ID.test(e.scryfallId)
    ? `id:${e.scryfallId.toLowerCase()}`
    : (e.setCode && e.number ? `sn:${e.setCode.toLowerCase()}|${e.number.toLowerCase()}` : null));
  const byKey = new Map();
  const wanted = new Map();
  for (const e of entries) {
    const k = key(e);
    if (!k || wanted.has(k)) continue;
    wanted.set(k, k.startsWith('id:')
      ? { key: k, id: `mtg-${e.scryfallId.toLowerCase()}` }
      : { key: k, set_id: e.setCode.toLowerCase(), number: e.number });
  }
  const ids = [...wanted.values()].filter(r => r.id).map(r => r.id);
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = await db.all(`SELECT id FROM card_cache WHERE id IN (${chunk.map(() => '?').join(',')})`, chunk);
    for (const r of rows) byKey.set(`id:${r.id.slice(4)}`, r.id);
  }
  const toFetch = [...wanted.values()].filter(r => !byKey.has(r.key));
  if (toFetch.length) {
    try {
      const { cards, pairs } = await scryfallApi.bulkFetchByIdentifier(toFetch);
      await scryfallApi.cacheCards(cards);
      for (const { row, card } of pairs) if (row.key) byKey.set(row.key, card.id);
    } catch (e) {
      // Reported per card below rather than failing the whole import: whatever
      // was already cached can still go in.
      console.warn(`Precon import: Scryfall lookup failed: ${e.message}`);
    }
  }
  const out = new Map();
  for (const e of entries) {
    const k = key(e);
    if (k && byKey.has(k)) out.set(e, byKey.get(k));
  }
  return out;
}

router.get('/worth', searchLimiter, route('Failed to value this deck', async (req, res) => {
  const file = String(req.query.file || '');
  if (!FILE_NAME.test(file)) return res.status(400).json({ error: 'A precon file name is required.' });
  let deck;
  try {
    deck = await mtgjsonApi.getDeck(file);
  } catch (error) {
    console.error(`Loading MTGJSON deck ${file} failed:`, error.message);
    return upstreamError(res, 'this deck');
  }
  if (!deck) return res.status(404).json({ error: 'MTGJSON lists no such deck.' });
  const entries = deckEntries(deck);
  const resolved = await resolveEntries(entries);
  const cards = await cardsById([...resolved.values()]);
  const valuation = valuationOf(req.user);
  let worth = 0;
  let unpriced = 0;
  for (const e of entries) {
    const card = cards.get(resolved.get(e));
    const value = card ? copyValue({ ...card, printing: printingOf(e), condition: 'Near Mint', market_value: null }, valuation) || 0 : 0;
    worth += value * e.count;
    if (!value) unpriced += e.count;
  }
  // By name: another printing of a card is that card. Basic lands say nothing.
  const names = [...new Set(entries.filter(e => !isBasic(e.name)).map(e => e.name.toLowerCase()))];
  const { n } = await db.get(
    `SELECT COUNT(DISTINCT LOWER(cc.name)) AS n FROM collection c JOIN card_cache cc ON cc.id = c.card_id
      WHERE c.user_id = ? AND c.list_type = 'collection' AND cc.game = 'mtg'
        AND LOWER(cc.name) IN (SELECT value FROM json_each(?))`,
    [req.user.id, JSON.stringify(names)]
  );
  res.json({ worth: worth ? Math.round(worth * 100) / 100 : null, currency: 'USD', unpriced, have: n });
}));

router.post('/import', importLimiter, route('Precon import failed', async (req, res) => {
  const { file, mode = 'collection', deck_box: deckBox = false, deck_name: deckName = '' } = req.body || {};
  if (!['collection', 'deck', 'both'].includes(mode)) {
    return res.status(400).json({ error: "mode must be 'collection', 'deck' or 'both'." });
  }
  if (!FILE_NAME.test(String(file || ''))) return res.status(400).json({ error: 'A precon file name is required.' });
  const toCollection = mode !== 'deck';
  const boxed = toCollection && deckBox === true;
  let locationId = (!boxed && req.body.location_id) || null;
  const toDeck = mode !== 'collection';

  if (toCollection && locationId) {
    const loc = await db.get(`SELECT id FROM locations WHERE id = ? AND user_id = ?`, [locationId, req.user.id]);
    if (!loc) return res.status(400).json({ error: 'Invalid location ID' });
  }

  let deck;
  try {
    deck = await mtgjsonApi.getDeck(String(file));
  } catch (error) {
    console.error(`Loading MTGJSON deck ${file} failed:`, error.message);
    return upstreamError(res, 'this deck');
  }
  if (!deck) return res.status(404).json({ error: 'MTGJSON lists no such deck.' });

  const entries = deckEntries(deck);
  const copies = entries.reduce((n, e) => n + e.count, 0);
  if (!entries.length) return res.status(400).json({ error: 'This deck lists no cards.' });
  if (copies > MAX_PRECON_COPIES) {
    return res.status(413).json({ error: `Too many cards (${copies}). Import at most ${MAX_PRECON_COPIES} at a time.` });
  }

  // Resolved before the transaction: a write transaction must not wait on the network.
  const resolved = await resolveEntries(entries);
  const unresolved = entries.filter(e => !resolved.has(e)).map(e => ({
    name: e.name, set: e.setCode, number: e.number, count: e.count, board: e.board,
  }));
  if (resolved.size === 0) {
    return res.status(400).json({ error: 'None of the cards in this deck could be found on Scryfall.', unresolved });
  }

  let added = 0;
  let unplaced = 0;
  let deckId = null;
  let place = null;
  const batchId = newBatchId();
  const cards = await cardsById([...resolved.values()]);
  const valuation = valuationOf(req.user);
  const name = String(deckName || '').trim().slice(0, 100) || deck.name;
  await db.withTransaction(async () => {
    if (toCollection) {
      // A copy is a row, as everywhere else (#64), each placed against the
      // copies filed before it.
      const copies = [];
      for (const e of entries) {
        const cardId = resolved.get(e);
        if (!cardId) continue;
        const printing = printingOf(e);
        const language = languages.toName(e.language);
        // Its day's value, as for any copy added without a price.
        const paid = defaultPricePaid(req.user, cards.get(cardId) || {}, { printing, condition: 'Near Mint' }, valuation);
        for (let i = 0; i < e.count; i++) copies.push({ card_id: cardId, printing, language, paid });
      }
      if (boxed) {
        locationId = await newContainer(req.user.id, { name, type: 'Deck Box', game: 'mtg', count: 1, capacity: Math.max(60, copies.length) });
        place = { id: locationId, name };
      }
      const events = [];
      const { placements, plan } = await placeCopies({ locationId, userId: req.user.id, copies });
      for (let i = 0; i < copies.length; i++) {
        const spot = placements[i];
        const compartmentId = spot.compartment_id || null;
        if (locationId && !compartmentId) unplaced++;
        const { lastID } = await db.run(
          `INSERT INTO collection
             (card_id, user_id, quantity, condition, printing, language, purchase_price,
              location_id, compartment_id, position, list_type, game)
           VALUES (?, ?, 1, 'Near Mint', ?, ?, ?, ?, ?, ?, 'collection', 'mtg')`,
          [copies[i].card_id, req.user.id, copies[i].printing, copies[i].language, copies[i].paid,
            compartmentId ? (spot.location_id || locationId) : null, compartmentId, compartmentId ? spot.position : 0]
        );
        events.push({
          entry_id: lastID, card_id: copies[i].card_id, event: 'added',
          changes: {
            // `source` as for any import (utils/importPipeline.js): not posted to friends.
            created: [null, true], source: [null, 'import'], printing: [null, copies[i].printing], condition: [null, 'Near Mint'], purchase_price: [null, copies[i].paid],
            ...(place ? { made_place: [null, place.id] } : {}),
          },
        });
        added++;
      }
      await recordEvents(req.user.id, events, { batchId });
      // Each compartment is renumbered by its own container's order: one a copy
      // overflowed into used to be re-sorted by the scheme of the container the
      // import was filed to.
      if (plan) await rebalanceCompartments(db, plan.touched());
    }
    if (toDeck) {
      const commander = (deck.boards.commander || []).length > 0 || /commander/i.test(deck.type);
      // MTGJSON's boards become the deck's: its commander leads the main deck, and
      // its sideBoard is the sideboard, which the deck's size does not count.
      const boardOf = (e) => (e.board === 'sideBoard' ? 'side' : 'main');
      const mainCopies = entries.reduce((n, e) => n + (boardOf(e) === 'main' ? e.count : 0), 0);
      const result = await db.run(
        `INSERT INTO decks (name, description, game, format, category, target_size, user_id)
         VALUES (?, ?, 'mtg', ?, 'Casual', ?, ?)`,
        [name, `${deck.type} · ${deck.code}${deck.releaseDate ? ` · ${deck.releaseDate}` : ''}`,
          commander ? 'Commander / EDH' : 'Standard', mainCopies || copies, req.user.id]
      );
      deckId = result.lastID;
      // Not through validateDeckAddition: a precon is a list of what the box
      // holds, and the deck view's job is to show which of those cards are not
      // owned yet — the same as a decklist pasted in when a deck is created.
      for (const e of entries) {
        const cardId = resolved.get(e);
        if (!cardId) continue;
        await db.run(
          `INSERT INTO deck_cards (deck_id, card_id, board, quantity, is_commander) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(deck_id, card_id, board) DO UPDATE SET
             quantity = quantity + excluded.quantity, is_commander = MAX(is_commander, excluded.is_commander)`,
          [deckId, cardId, boardOf(e), e.count, e.board === 'commander' ? 1 : 0]
        );
      }
    }
  });

  const skipped = unresolved.length
    ? ` ${unresolved.length} card${unresolved.length === 1 ? '' : 's'} could not be found on Scryfall and ${unresolved.length === 1 ? 'was' : 'were'} skipped.`
    : '';
  res.json({
    success: true,
    added,
    unplaced,
    deck: deckId ? { id: deckId, name } : null,
    place,
    batch_id: added ? batchId : null,
    unresolved,
    message: `Imported ${deck.name}.${skipped}`,
  });
}));

module.exports = router;
