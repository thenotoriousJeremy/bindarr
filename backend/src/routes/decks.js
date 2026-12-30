const express = require('express');
const db = require('../db');
const cardApi = require('../utils/cardApi');
const games = require('../utils/games');
const { parseCardRow, recordPrice } = require('../utils/priceHelpers');
const { validateDeckAddition, loadRules } = require('../utils/deckRules');
const {
  deckAvailability, locationsFor, checkoutDeck, returnDeck, deleteDeck, syncDeckAllocation,
} = require('../utils/deckAllocation');
const { deckSummaries, previewList } = require('../utils/deckSummary');
const scryfallApi = require('../scryfallApi');
const { parseManaboxText, parseDecklist } = require('../utils/csvMappers');
const { nameSpellings } = require('../../../shared/decklist.mjs');
const { cardsOfProduct, matchImport } = require('../utils/deckImport');
const { parseBoard } = require('../utils/deckBoards');
const { route } = require('../utils/route');

const router = express.Router();

// A deck card's copy count, or null. Whole numbers only, from 1: parseInt turned
// 2.5 into 2 and let 0 through as a row nobody could see, and removing a card is
// DELETE /:id/cards/:card_id, which is what the deck builder sends for zero.
const MAX_DECK_QUANTITY = 999;
function deckQuantity(raw) {
  const n = typeof raw === 'string' && /^\s*\d+\s*$/.test(raw) ? Number(raw) : raw;
  return Number.isInteger(n) && n >= 1 && n <= MAX_DECK_QUANTITY ? n : null;
}

// A pasted decklist as { cardId, quantity, board, commander } entries, in line
// order, from cached cards only: the printing a line names (set code and collector
// number, English first) when it is cached, else the first cached card of that
// name. Lines that match nothing are dropped, as they always were. A line's board
// and commander mark come from its section (shared/decklist.mjs); a Maybeboard
// card is no part of the deck and is left out.
//
// One query per kind of lookup for the whole list, not one per line: matching a
// lower-cased name cannot use an index, so every line was a scan of card_cache —
// 8 ms a line at 20,000 cached cards.
// With `userId`, a line that names no printing gets one the user owns. `unmatched`
// collects the names no cached card has.
async function resolveDecklistLines(text, game, { userId = null, unmatched = [] } = {}) {
  // The name without the set code, collector number and *F* marker an MTG Arena
  // or Moxfield line carries: with them it matched no card.
  const lines = parseDecklist(text).filter(p => p.board && p.quantity > 0);
  // Lower-cased the way SQLite's LOWER() does it: ASCII letters only.
  const lower = (v) => String(v || '').replace(/[A-Z]/g, c => c.toLowerCase());
  const CHUNK = 300;
  const byPrinting = new Map();
  const printings = [...new Set(lines.filter(p => p.set_code && p.collector_number)
    .map(p => JSON.stringify([lower(p.set_code), String(p.collector_number)])))].map(k => JSON.parse(k));
  for (let i = 0; i < printings.length; i += CHUNK) {
    const part = printings.slice(i, i + CHUNK);
    const rows = await db.all(
      `SELECT id, LOWER(set_id) AS set_key, number FROM card_cache
        WHERE game = ? AND (LOWER(set_id), number) IN (VALUES ${part.map(() => '(?, ?)').join(', ')})
        ORDER BY language = 'English' DESC, rowid`,
      [game, ...part.flat()]
    );
    for (const r of rows) {
      const key = JSON.stringify([r.set_key, r.number]);
      if (!byPrinting.has(key)) byPrinting.set(key, r.id);
    }
  }
  const owned = `EXISTS (SELECT 1 FROM collection c WHERE c.user_id = ? AND c.card_id = card_cache.id AND c.list_type = 'collection')`;
  const byName = new Map();
  const spellings = (p) => nameSpellings(p.name, game).map(lower);
  const names = [...new Set(lines.flatMap(spellings).filter(Boolean))];
  for (let i = 0; i < names.length; i += CHUNK) {
    const part = names.slice(i, i + CHUNK);
    const rows = await db.all(
      `SELECT id, LOWER(name) AS name_key FROM card_cache
        WHERE game = ? AND LOWER(name) IN (${part.map(() => '?').join(', ')})
        ORDER BY ${owned} DESC, rowid`,
      [game, ...part, userId]
    );
    for (const r of rows) if (!byName.has(r.name_key)) byName.set(r.name_key, r.id);
  }
  // A line whose name only exists with more after it is still that card: "Vex -
  // Gloomist (Alternate Art)", "Black Cat (Felicia Hardy)". Plain printings come first.
  // In Marvel Champions what follows tells apart cards that a list calls the same, so
  // there one the user owns does, also before another card called just that.
  const byShortName = new Map();
  const ownedFirst = game === 'champions';
  const rules = await loadRules();
  const shortName = rules.LIST_NAMES[game];
  const ofProduct = await cardsOfProduct(game);
  if (shortName) {
    const rows = await db.all(`SELECT id, name, ${owned} AS owned FROM card_cache WHERE game = ? ORDER BY ${ownedFirst ? 'owned DESC, ' : ''}name LIKE '%)', rowid`, [userId, game]);
    for (const r of rows) {
      const short = shortName(r.name);
      if (!byShortName.has(short)) byShortName.set(short, r);
    }
  }
  const cardOf = (p) => {
    const exact = spellings(p).map(n => byName.get(n)).find(Boolean);
    if (!shortName) return exact;
    const loose = byShortName.get(shortName(p.name));
    const mine = ownedFirst && loose?.owned && !p.name.endsWith(')');
    return ofProduct(p)?.[0].id || (mine ? loose.id : exact || loose?.id);
  };
  const out = [];
  for (const p of lines) {
    const printing = p.set_code && p.collector_number
      ? byPrinting.get(JSON.stringify([lower(p.set_code), String(p.collector_number)]))
      : null;
    const cardId = printing || cardOf(p);
    if (cardId) out.push({ cardId, quantity: p.quantity, board: p.board, commander: p.commander });
    else unmatched.push({ name: p.name, quantity: p.quantity });
  }
  if (game === 'champions') {
    const cards = await db.all(
      `SELECT id, supertype, types, attributes FROM card_cache WHERE game = ? AND (supertype = 'Hero' OR id IN (SELECT value FROM json_each(?)))`,
      [game, JSON.stringify(out.map(e => e.cardId))]
    );
    const listed = new Set(out.map(e => e.cardId));
    const heroes = rules.heroLeftOut(cards.filter(c => listed.has(c.id)), cards);
    out.unshift(...heroes.map(c => ({ cardId: c.id, quantity: 1, board: 'main', commander: false })));
  }
  return out;
}

// A pasted decklist's entries, resolved before anything is written: the deck used to
// be inserted first and the cards looked up after, so a Scryfall failure left half a
// deck, and the retry made another.
async function readList(text, format, game, userId) {
  const unmatched = [];
  if (!text || typeof text !== 'string') return { entries: [], unmatched };
  if (format !== 'manabox' || game !== 'mtg') {
    return { entries: await resolveDecklistLines(text, game, { userId, unmatched }), unmatched };
  }
  // ManaBox identifies a printing by set and collector number, so resolve those
  // identifiers in batches instead of guessing from a card name shared by many
  // printings.
  const items = parseManaboxText(text, { boards: true });
  const { cards, pairs } = await scryfallApi.bulkFetchByIdentifier(items.map(item => ({
    ...item,
    set_id: item.set_code,
    number: item.collector_number
  })));
  await scryfallApi.cacheCards(cards);
  return { entries: pairs.map(({ row, card }) => ({ cardId: card.id, quantity: row.quantity, board: row.board, commander: row.commander })), unmatched };
}

// What a pasted list would be as a deck: how much of it is owned, and what the rest
// costs. Writes nothing to any deck.
router.post('/preview', route("Couldn't read the decklist", async (req, res) => {
  const { decklist_text, decklist_format = 'plain', game = 'pokemon', any_printing } = req.body || {};
  const deckGame = games.parseGame(game);
  if (!deckGame || !games.hasFeature(deckGame, 'decks')) return res.status(400).json({ error: 'Invalid game' });
  const rules = await loadRules();
  const anyPrinting = rules.supportsAnyPrinting(deckGame)
    && (any_printing === undefined ? rules.defaultAnyPrinting(deckGame) : !!any_printing);
  const { entries, unmatched } = await readList(decklist_text, decklist_format, deckGame, req.user.id);
  res.json({ ...await previewList(entries, { game: deckGame, anyPrinting, userId: req.user.id }), unmatched });
}));

// A list pasted into this deck, matched against the user's cards: what adding it, or
// taking its counts, would make of each (utils/deckImport.js). Writes nothing.
router.post('/:id/match', route("Couldn't read the decklist", async (req, res) => {
  const deck = await db.get(`SELECT id, game, format, any_printing FROM decks WHERE id = ? AND user_id = ?`, [req.params.id, req.user.id]);
  if (!deck) return res.status(404).json({ error: "Couldn't find that deck" });
  const text = req.body?.decklist_text;
  res.json({ lines: typeof text === 'string' ? await matchImport(deck, text, req.user.id) : [] });
}));

// Get User Decks
router.get('/', route("Couldn't load your decks", async (req, res) => {
  const rows = await db.all(`
    SELECT id, name, description, game, format, category, accent_color, cover_card_id, target_size,
           any_printing, created_at, checked_out, checked_out_at
      FROM decks WHERE user_id = ? ORDER BY created_at DESC
  `, [req.user.id]);
  res.json(await deckSummaries(rows, req.user.id));
}));

// "Make a copy": the deck and its cards again, not checked out. Null when `from`
// is no deck of the user's.
function copyDeck(from, name, userId) {
  return db.withTransaction(async () => {
    const deck = await db.get(`SELECT * FROM decks WHERE id = ? AND user_id = ?`, [from, userId]);
    if (!deck) return null;
    const columns = 'description, game, format, category, accent_color, cover_card_id, target_size, any_printing';
    const made = await db.run(
      `INSERT INTO decks (name, ${columns}, user_id) SELECT ?, ${columns}, user_id FROM decks WHERE id = ?`,
      [String(name || '').trim() || deck.name, deck.id]
    );
    await db.run(
      `INSERT INTO deck_cards (deck_id, card_id, board, quantity, is_commander)
       SELECT ?, card_id, board, quantity, is_commander FROM deck_cards WHERE deck_id = ? ORDER BY rowid`,
      [made.lastID, deck.id]
    );
    return made.lastID;
  });
}

// Create Deck
router.post('/', route("Couldn't create the deck", async (req, res) => {
  const { 
    name, 
    description = '', 
    game = 'pokemon',
    format = 'Standard',
    category = 'Competitive',
    accent_color = '#eab308',
    target_size = 60,
    any_printing,
    decklist_text = '',
    decklist_format = 'plain',
    copy_of
  } = req.body;

  if (copy_of !== undefined) {
    const id = await copyDeck(copy_of, name, req.user.id);
    if (!id) return res.status(404).json({ error: "Couldn't find that deck" });
    return res.status(201).json({ message: 'Deck copied', id });
  }

  if (!name) {
    return res.status(400).json({ error: 'Give the deck a name', code: 'deck_name_required' });
  }
  // A game the registry does not know is refused; it used to become a Pokémon deck.
  const deckGame = games.parseGame(game);
  if (!deckGame || !games.hasFeature(deckGame, 'decks')) {
    return res.status(400).json({ error: 'Invalid game' });
  }
  const targetSizeNum = parseInt(target_size, 10) || 60;

  // Unset means the game's default: on for Magic and Lorcana, never for Pokémon,
  // whose printings are not interchangeable.
  const rules = await loadRules();
  const anyPrinting = rules.supportsAnyPrinting(deckGame)
    && (any_printing === undefined ? rules.defaultAnyPrinting(deckGame) : !!any_printing);

  // Optional decklist import. A Sideboard section goes to the sideboard and a
  // Commander section's cards lead the deck (shared/decklist.mjs reads the sections).
  const { entries: deckCards } = await readList(decklist_text, decklist_format, deckGame, req.user.id);

  // The deck and its cards together, or neither.
  const newDeckId = await db.withTransaction(async () => {
    const result = await db.run(
      `INSERT INTO decks (name, description, game, format, category, accent_color, target_size, any_printing, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [name, description, deckGame, format, category, accent_color, targetSizeNum, anyPrinting ? 1 : 0, req.user.id]
    );
    for (const { cardId, quantity, board, commander } of deckCards) {
      await db.run(
        `INSERT INTO deck_cards (deck_id, card_id, board, quantity, is_commander) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(deck_id, card_id, board) DO UPDATE SET
           quantity = quantity + EXCLUDED.quantity, is_commander = MAX(is_commander, EXCLUDED.is_commander)`,
        [result.lastID, cardId, board, quantity, commander && board === 'main' ? 1 : 0]
      );
    }
    return result.lastID;
  });

  res.status(201).json({ message: 'Deck created', id: newDeckId });
}));

// Get Deck Details (with Cards)
router.get('/:id', route("Couldn't load the deck", async (req, res) => {
  const { id } = req.params;
  const deck = await db.get(`SELECT * FROM decks WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!deck) {
    return res.status(404).json({ error: "Couldn't find that deck" });
  }

  // The card text the deck rules read comes along (shared/deckRules.mjs runs in
  // the deck builder too); ownership comes from the allocation plan, one pass over
  // the collection for the whole deck. One row per card per board, the main
  // deck's first.
  const cards = await db.all(`
    SELECT
      dc.quantity,
      dc.is_commander,
      dc.board,
      cc.id,
      cc.name, cc.printed_name,
      cc.supertype,
      cc.subtypes,
      cc.types,
      cc.rarity,
      cc.set_id,
      cc.set_name,
      (SELECT ptcgo_code FROM sets WHERE id = cc.set_id AND cc.game = 'pokemon') AS ptcgo_code,
      cc.number,
      cc.image_url,
      cc.price_trend,
      cc.price_currency,
      cc.cmc,
      cc.color_identity,
      cc.oracle_id,
      cc.oracle_text,
      cc.attributes,
      cc.game,
      cc.orientation
    FROM deck_cards dc
    JOIN card_cache cc ON dc.card_id = cc.id
    WHERE dc.deck_id = ?
    ORDER BY dc.board = 'side', dc.rowid
  `, [id]);
  const availability = await deckAvailability(deck, req.user.id);
  // The plan has one entry per card, whichever boards list it (the copies are the
  // same copies), so a card in both shares out what the entry has: the main
  // deck's row first, which comes first.
  const shared = new Map();

  res.json({
    ...deck,
    cards: cards.map(row => {
      const p = availability.get(row.id);
      const has = p ? p.card.quantity - p.need : 0;
      const taken = shared.get(row.id) || 0;
      const allocated = Math.min(row.quantity, Math.max(0, has - taken));
      shared.set(row.id, taken + allocated);
      return {
        ...parseCardRow(row),
        // Copies of this card (any printing, when the deck accepts it) owned, and
        // how many of those other checked-out decks hold: the same on each of a
        // card's rows, since both boards draw on the one collection.
        owned_qty: p ? p.owned : 0,
        locked_qty: p ? p.locked : 0,
        locked_decks: p && p.lockedBy.size ? [...p.lockedBy].join(', ') : null,
        // How many copies the row has to play with — what the deck holds when
        // checked out, what a checkout would take otherwise — and how many it lacks.
        allocated_qty: allocated,
        missing_qty: row.quantity - allocated,
      };
    })
  });
}));

// Get physical locations for cards in a deck
router.get('/:id/locations', route("Couldn't load where the cards are", async (req, res) => {
  const { id } = req.params;
  const deck = await db.get(`SELECT * FROM decks WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!deck) return res.status(404).json({ error: "Couldn't find that deck" });

  // A checked-out deck's pull list is the copies it actually holds; any other
  // deck's is what checking it out would take. Copies another checked-out deck
  // holds are never offered — they are not in storage to be pulled.
  res.json(locationsFor(await deckAvailability(deck, req.user.id)));
}));

// Update Deck Metadata
router.put('/:id', route("Couldn't save the deck", async (req, res) => {
  const { id } = req.params;
  const { name, description, format, category, accent_color, target_size, any_printing, cover_card_id } = req.body;

  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'Give the deck a name', code: 'deck_name_required' });
  }
  const targetSize = target_size === undefined ? null : parseInt(target_size, 10);
  if (target_size !== undefined && (!Number.isInteger(targetSize) || targetSize < 1 || targetSize > 300)) {
    return res.status(400).json({ error: 'Decks can have 1 to 300 cards' });
  }

  const deck = await db.get(`SELECT id, game, checked_out, any_printing FROM decks WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!deck) {
    return res.status(404).json({ error: "Couldn't find that deck" });
  }
  const rules = await loadRules();
  const anyPrinting = any_printing === undefined
    ? null
    : (rules.supportsAnyPrinting(deck.game || 'pokemon') && !!any_printing ? 1 : 0);

  await db.run(
    `UPDATE decks
     SET name = ?, description = COALESCE(?, description), format = COALESCE(?, format), category = COALESCE(?, category),
         accent_color = COALESCE(?, accent_color), target_size = COALESCE(?, target_size),
         any_printing = COALESCE(?, any_printing), cover_card_id = CASE WHEN ? THEN ? ELSE cover_card_id END
     WHERE id = ? AND user_id = ?`,
    [String(name).trim(), description, format, category, accent_color, targetSize, anyPrinting,
      // Absent keeps the cover; empty goes back to picking one itself.
      cover_card_id === undefined ? 0 : 1, typeof cover_card_id === 'string' && cover_card_id ? cover_card_id : null,
      id, req.user.id]
  );

  // Out on the table, a deck that stops accepting other printings gives those
  // copies back (and one that starts may pick some up).
  if (deck.checked_out && anyPrinting !== null && anyPrinting !== deck.any_printing) {
    await syncDeckAllocation(deck.id, req.user.id);
  }

  res.json({ message: 'Deck saved' });
}));

// Delete Deck
router.delete('/:id', route("Couldn't delete the deck", async (req, res) => {
  const { id } = req.params;
  res.json({ message: 'Deck deleted', trash_batch: await deleteDeck(id, req.user.id) });
}));

// Add/Update Card in Deck. `quantity` is the card's new count in `board` ('main',
// the default, or 'side' for the sideboard).
router.post('/:id/cards', route("Couldn't add the card to the deck", async (req, res) => {
  const { id } = req.params;
  const { card_id } = req.body;
  const quantity = deckQuantity(req.body.quantity === undefined ? 1 : req.body.quantity);
  const board = parseBoard(req.body.board);

  if (!card_id) {
    return res.status(400).json({ error: 'card_id is required' });
  }
  if (quantity === null) {
    return res.status(400).json({ error: `quantity must be a whole number from 1 to ${MAX_DECK_QUANTITY}` });
  }
  if (typeof card_id !== 'string') {
    return res.status(400).json({ error: 'card_id must be a string' });
  }
  if (!board) {
    return res.status(400).json({ error: "board must be 'main' or 'side'" });
  }

  // Verify deck ownership
  const deck = await db.get(`SELECT id, checked_out FROM decks WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!deck) {
    return res.status(404).json({ error: "Couldn't find that deck" });
  }

  // Ensure card metadata exists in cache. Dispatch on the ID, because only the
  // provider that minted it can resolve it: this asked pokemontcg.io for every
  // uncached card, and tcgApi.getCardById short-circuits on 'mtg-' and
  // 'tcgdex-' ids to whatever is cached — so an uncached MTG or non-English
  // Pokémon card came back null and the deck refused it as "not found on the
  // Pokémon TCG API", for a card that exists on a provider it never asked.
  let card = await db.get(`SELECT id FROM card_cache WHERE id = ?`, [card_id]);
  if (!card) {
    console.log(`Card ${card_id} not in cache. Fetching...`);
    const apiCard = await cardApi.getCardById(card_id, { tcgApiKey: req.user.tcg_api_key });
    if (!apiCard) {
      return res.status(404).json({ error: `Couldn't find card ${card_id}` });
    }
  }

  // Enforce deck rules (owned-copy cap + the format's copy limit per name, both
  // counting the card's copies in the other board too). quantity here is the
  // absolute new count for this card in this board, so validate it directly.
  const check = await validateDeckAddition({
    deckId: id, userId: req.user.id, cardId: card_id, newQty: quantity, board, allowMissing: req.body.allow_missing === true,
  });
  if (!check.ok) return res.status(400).json({ error: check.error });

  // Insert or update quantities
  await db.run(`
    INSERT INTO deck_cards (deck_id, card_id, board, quantity)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(deck_id, card_id, board) DO UPDATE SET quantity = ?
  `, [id, card_id, board, quantity, quantity]);
  if (deck.checked_out) await syncDeckAllocation(deck.id, req.user.id);

  // Record initial price history trend if card is added
  const cacheCard = await db.get(`SELECT price_trend FROM card_cache WHERE id = ?`, [card_id]);
  if (cacheCard) await recordPrice(card_id, cacheCard.price_trend);

  res.json({ message: 'Deck saved' });
}));

// Remove Card from Deck: from the main deck, or with ?board=side from the sideboard.
router.delete('/:id/cards/:card_id', route("Couldn't remove the card from the deck", async (req, res) => {
  const { id, card_id } = req.params;
  const board = parseBoard(req.query.board);
  if (!board) return res.status(400).json({ error: "board must be 'main' or 'side'" });
  // Verify deck ownership
  const deck = await db.get(`SELECT id, checked_out FROM decks WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!deck) {
    return res.status(404).json({ error: "Couldn't find that deck" });
  }

  await db.run(`DELETE FROM deck_cards WHERE deck_id = ? AND card_id = ? AND board = ?`, [id, card_id, board]);
  if (deck.checked_out) await syncDeckAllocation(deck.id, req.user.id);
  res.json({ message: 'Card removed from the deck' });
}));

// Move copies of a card between the main deck and the sideboard: { from, to,
// quantity } (one copy unless it says). Nothing a rule counts changes — the deck
// lists as many copies of the card as before, and the copy limit and the copies
// owned count both boards together — so nothing is checked but the copies being
// there, and a checked-out deck goes on holding the copies it holds. A commander
// moved out of the main deck whole stops leading it: the sideboard has no command
// zone.
router.post('/:id/cards/:card_id/move', route("Couldn't move the card", async (req, res) => {
  const { id, card_id } = req.params;
  const body = req.body || {};
  const from = parseBoard(body.from);
  const to = parseBoard(body.to);
  const quantity = deckQuantity(body.quantity === undefined ? 1 : body.quantity);
  if (!from || !to || from === to) {
    return res.status(400).json({ error: "from and to must be 'main' and 'side', one each" });
  }
  if (quantity === null) {
    return res.status(400).json({ error: `quantity must be a whole number from 1 to ${MAX_DECK_QUANTITY}` });
  }
  const deck = await db.get(`SELECT id FROM decks WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!deck) {
    return res.status(404).json({ error: "Couldn't find that deck" });
  }
  const refusal = await db.withTransaction(async () => {
    const row = await db.get(`SELECT quantity FROM deck_cards WHERE deck_id = ? AND card_id = ? AND board = ?`, [id, card_id, from]);
    if (!row) return { status: 404, error: "That card isn't in this deck" };
    if (row.quantity < quantity) {
      return { status: 400, error: `There ${row.quantity === 1 ? 'is' : 'are'} only ${row.quantity} to move` };
    }
    const there = await db.get(`SELECT quantity FROM deck_cards WHERE deck_id = ? AND card_id = ? AND board = ?`, [id, card_id, to]);
    if ((there ? there.quantity : 0) + quantity > MAX_DECK_QUANTITY) {
      return { status: 400, error: `You can have up to ${MAX_DECK_QUANTITY} copies of a card here` };
    }
    if (row.quantity === quantity) {
      await db.run(`DELETE FROM deck_cards WHERE deck_id = ? AND card_id = ? AND board = ?`, [id, card_id, from]);
    } else {
      await db.run(`UPDATE deck_cards SET quantity = quantity - ? WHERE deck_id = ? AND card_id = ? AND board = ?`, [quantity, id, card_id, from]);
    }
    await db.run(
      `INSERT INTO deck_cards (deck_id, card_id, board, quantity) VALUES (?, ?, ?, ?)
       ON CONFLICT(deck_id, card_id, board) DO UPDATE SET quantity = quantity + EXCLUDED.quantity`,
      [id, card_id, to, quantity]
    );
    return null;
  });
  if (refusal) return res.status(refusal.status).json({ error: refusal.error });
  res.json({ message: to === 'side' ? 'Moved to the sideboard' : 'Moved to the main deck' });
}));

// Mark a card as (one of) the deck's commander(s), or unmark it. Whether the
// command zone is legal — how many, which pairs, colour identity — is a warning in
// the deck builder, not a refusal here: a zone is built one card at a time. Only a
// main deck card can lead it.
router.put('/:id/cards/:card_id/commander', route("Couldn't save the commander", async (req, res) => {
  const { id, card_id } = req.params;
  const deck = await db.get(`SELECT id FROM decks WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!deck) {
    return res.status(404).json({ error: "Couldn't find that deck" });
  }
  const result = await db.run(
    `UPDATE deck_cards SET is_commander = ? WHERE deck_id = ? AND card_id = ? AND board = 'main'`,
    [req.body && req.body.commander ? 1 : 0, id, card_id]
  );
  if (result.changes === 0) {
    return res.status(404).json({ error: "That card isn't in this deck" });
  }
  res.json({ message: 'Commander updated' });
}));

// Checkout Deck (mark as in play). Claims the exact copies the deck takes, all or
// none: a shortfall is a 400 naming each missing card (`partial: true` takes what
// there is), and copies claimed by a concurrent checkout are a 409 — never two
// decks holding one card.
router.put('/:id/checkout', route("Couldn't take out the deck", async (req, res) => {
  await checkoutDeck(req.params.id, req.user.id, { partial: req.body?.partial === true });
  res.json({ message: 'Deck taken out' });
}));

// Return Deck (mark as returned to storage), releasing the copies it held.
router.put('/:id/return', route("Couldn't put the deck back", async (req, res) => {
  await returnDeck(req.params.id, req.user.id);
  res.json({ message: 'Deck put back' });
}));

module.exports = router;
