const express = require('express');
const db = require('../db');
const { trashThing } = require('../utils/thingTrash');
const cardApi = require('../utils/cardApi');
const games = require('../utils/games');
const { defaultList, ensureDefaultList } = require('../utils/defaultWishlist');
const { deckAvailability } = require('../utils/deckAllocation');
const { evaluatedItems } = require('../utils/listItems');
const {
  LIST_KINDS, CONDITIONS, parseQuantity, summarize, summarizeByGame, sameCard,
} = require('../utils/listOwnership');
const { route } = require('../utils/route');
const { newBatchId } = require('../utils/collectionHistory');

// Named card lists (wishlists, buylists, missing lists) and the deck/collection
// actions that feed them. Mounted at /api, so every path is spelled in full —
// the same convention as routes/collection.js. Every query is scoped to
// req.user.id; a list id belonging to someone else is a 404, never a 403, so
// ids cannot be probed.
const router = express.Router();

// The games a list can be scoped to are the registry's (utils/games), not the
// scan catalog's: a game is listable whether or not it can be scanned, and
// checking one never loads the scan stack.

const NAME_MAX = 120;
const NOTES_MAX = 2000;
const PRICE_MAX = 1e7;

const cleanText = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

// What a list body may say, validated in one place for create and update.
// Returns { error } or { values } holding only the fields that were sent.
function listFields(body, { creating }) {
  const values = {};
  if (creating || body.name !== undefined) {
    const name = cleanText(body.name, NAME_MAX);
    if (!name) return { error: 'Give the list a name' };
    values.name = name;
  }
  if (body.kind !== undefined || creating) {
    const kind = body.kind === undefined ? 'wishlist' : body.kind;
    if (!LIST_KINDS.includes(kind)) return { error: `kind must be one of: ${LIST_KINDS.join(', ')}` };
    values.kind = kind;
  }
  if (body.game !== undefined) {
    const game = body.game === null || body.game === '' || body.game === 'any' ? null : body.game;
    if (game !== null && !games.isGame(game)) return { error: 'Invalid game' };
    values.game = game;
  }
  if (body.notes !== undefined) values.notes = cleanText(body.notes, NOTES_MAX);
  return { values };
}

// Item fields shared by add and edit. `any_printing`, `condition_min` and
// `language` decide which owned copies count, so they are checked, not trusted.
function itemFields(body) {
  const values = {};
  if (body.any_printing !== undefined) values.any_printing = body.any_printing ? 1 : 0;
  if (body.condition_min !== undefined) {
    const c = body.condition_min || null;
    if (c !== null && !CONDITIONS.includes(c)) return { error: 'Invalid condition_min' };
    values.condition_min = c;
  }
  if (body.language !== undefined) {
    values.language = body.language ? require('../utils/languages').toName(body.language) : null;
  }
  if (body.notes !== undefined) values.notes = cleanText(body.notes, NOTES_MAX);
  if (body.price_max !== undefined) {
    const none = body.price_max === null || body.price_max === '';
    const price = none ? null : Number(body.price_max);
    if (!none && !(price > 0 && price <= PRICE_MAX)) return { error: 'Enter a max price above 0' };
    const currency = body.price_max_currency || 'USD';
    if (!/^[A-Z]{3}$/.test(currency)) return { error: 'Invalid price_max_currency' };
    values.price_max = price;
    values.price_max_currency = none ? null : currency;
  }
  return { values };
}

const ownList = (listId, userId) =>
  db.get(`SELECT * FROM card_lists WHERE id = ? AND user_id = ?`, [listId, userId]);

// Fetch the card into card_cache if this install has never seen it. Same
// dispatch every add uses: only the provider that minted the id can resolve it.
async function ensureCard(cardId, user) {
  let card = await db.get(`SELECT * FROM card_cache WHERE id = ?`, [cardId]);
  if (!card) {
    await cardApi.getCardById(cardId, { tcgApiKey: user.tcg_api_key }).catch(() => null);
    card = await db.get(`SELECT * FROM card_cache WHERE id = ?`, [cardId]);
  }
  return card;
}

const touch = (listId) => db.run(`UPDATE card_lists SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [listId]);

// --- Lists ---

// Every list with its sums, in all (`summary`) and for each game its cards are of
// (`by_game`): the app shows one game at a time, and a list of any game can hold several.
router.get('/lists', route("Couldn't load your lists", async (req, res) => {
  const lists = await db.all(
    `SELECT * FROM card_lists WHERE user_id = ? ORDER BY is_default DESC, updated_at DESC, id DESC`, [req.user.id]
  );
  const items = await evaluatedItems(req.user.id, lists.map(l => l.id));
  res.json(lists.map((l) => {
    const own = items.filter(i => i.list_id === l.id);
    return { ...l, summary: summarize(own), by_game: summarizeByGame(own) };
  }));
}));

router.post('/lists', route("Couldn't create the list", async (req, res) => {
  const { error, values } = listFields(req.body || {}, { creating: true });
  if (error) return res.status(400).json({ error });
  const result = await db.run(
    `INSERT INTO card_lists (user_id, name, kind, game, notes) VALUES (?, ?, ?, ?, ?)`,
    [req.user.id, values.name, values.kind, values.game ?? null, values.notes ?? '']
  );
  res.status(201).json(await ownList(result.lastID, req.user.id));
}));

// --- The default Wishlist ---
//
// The list the heart on a card adds to, so wanting a card needs no setup: it is
// made on the first add (utils/defaultWishlist.js, which the old collection
// wishlist's migration and every request still naming that wishlist use too).
// Declared before /lists/:id so 'default' is never read as an id.

const BULK_MAX = 500;

const defaultCardIds = async (listId) => (listId == null ? [] :
  (await db.all(`SELECT card_id FROM card_list_items WHERE list_id = ? ORDER BY id`, [listId])).map(r => r.card_id));

// Which cards are on it, for the hearts. Reading never creates the list.
router.get('/lists/default', route("Couldn't load your wishlist", async (req, res) => {
  const list = await defaultList(req.user.id);
  res.json({ list: list || null, card_ids: await defaultCardIds(list && list.id) });
}));

// Add cards ({ card_ids: [...] }). A card already on it stays as it is -- a heart
// means "I want this", not "one more" -- and is reported as already there.
router.post('/lists/default/items', route("Couldn't add it to your wishlist", async (req, res) => {
  const raw = (req.body || {}).card_ids;
  if (!Array.isArray(raw) || raw.length === 0) return res.status(400).json({ error: 'card_ids must be a non-empty list' });
  if (raw.length > BULK_MAX) return res.status(400).json({ error: `You can pick up to ${BULK_MAX} cards at a time` });
  if (raw.some(id => typeof id !== 'string' || !id.trim() || id.length > 200)) {
    return res.status(400).json({ error: 'card_ids must be card id strings' });
  }
  const ids = [...new Set(raw.map(id => id.trim()))];
  const list = await ensureDefaultList(req.user.id);
  let added = 0;
  let already = 0;
  const failed = [];
  for (const cardId of ids) {
    const card = await ensureCard(cardId, req.user);
    if (!card) { failed.push(cardId); continue; }
    const result = await db.run(
      `INSERT INTO card_list_items (list_id, card_id, quantity_wanted) VALUES (?, ?, 1)
       ON CONFLICT(list_id, card_id) DO NOTHING`,
      [list.id, cardId]
    );
    if (result.changes) added++; else already++;
  }
  if (added) await touch(list.id);
  res.status(added ? 201 : 200).json({ list, added, already, failed, card_ids: await defaultCardIds(list.id) });
}));

// Take a card off it (the heart tapped again).
router.delete('/lists/default/items/:cardId', route("Couldn't remove it from your wishlist", async (req, res) => {
  const list = await defaultList(req.user.id);
  let removed = 0;
  if (list) {
    removed = (await db.run(`DELETE FROM card_list_items WHERE list_id = ? AND card_id = ?`, [list.id, req.params.cardId])).changes;
    if (removed) await touch(list.id);
  }
  res.json({ removed, card_ids: await defaultCardIds(list && list.id) });
}));

router.get('/lists/:id', route("Couldn't load the list", async (req, res) => {
  const list = await ownList(req.params.id, req.user.id);
  if (!list) return res.status(404).json({ error: "Couldn't find that list" });
  const items = await evaluatedItems(req.user.id, [list.id]);
  res.json({ ...list, items, summary: summarize(items) });
}));

router.put('/lists/:id', route("Couldn't save the list", async (req, res) => {
  const { error, values } = listFields(req.body || {}, { creating: false });
  if (error) return res.status(400).json({ error });
  const list = await ownList(req.params.id, req.user.id);
  if (!list) return res.status(404).json({ error: "Couldn't find that list" });
  // Narrowing a list to one game must not strand cards of another on it.
  if (values.game) {
    const other = await db.get(
      `SELECT cc.name FROM card_list_items i JOIN card_cache cc ON cc.id = i.card_id
        WHERE i.list_id = ? AND COALESCE(cc.game, 'pokemon') != ? LIMIT 1`, [list.id, values.game]
    );
    if (other) return res.status(400).json({ error: `This list has a card from another game: ${other.name}` });
  }
  const cols = Object.keys(values);
  if (cols.length) {
    await db.run(
      `UPDATE card_lists SET ${cols.map(c => `${c} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND user_id = ?`,
      [...cols.map(c => values[c]), list.id, req.user.id]
    );
  }
  res.json(await ownList(list.id, req.user.id));
}));

router.delete('/lists/:id', route("Couldn't delete the list", async (req, res) => {
  const batch = await trashThing('list', req.params.id, req.user.id);
  if (!batch) return res.status(404).json({ error: "Couldn't find that list" });
  res.json({ message: 'List deleted', trash_batch: batch });
}));

// --- Items ---

// One card onto a list, merging into the item already there: the quantities
// add up, capped at the 9999 ceiling, and only the fields that were sent change.
const mergeItem = (listId, cardId, qty, values) => db.run(
  `INSERT INTO card_list_items (list_id, card_id, quantity_wanted, any_printing, condition_min, language, notes, price_max, price_max_currency)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
   ON CONFLICT(list_id, card_id) DO UPDATE SET
     quantity_wanted = MIN(9999, quantity_wanted + excluded.quantity_wanted),
     any_printing = COALESCE(?, any_printing),
     condition_min = CASE WHEN ? THEN excluded.condition_min ELSE condition_min END,
     language = CASE WHEN ? THEN excluded.language ELSE language END,
     notes = CASE WHEN ? THEN excluded.notes ELSE notes END,
     price_max_currency = CASE WHEN ? THEN excluded.price_max_currency ELSE price_max_currency END,
     price_max = CASE WHEN ? THEN excluded.price_max ELSE price_max END`,
  [listId, cardId, qty, values.any_printing ?? 0, values.condition_min ?? null, values.language ?? null, values.notes ?? '',
    values.price_max ?? null, values.price_max_currency ?? null,
    values.any_printing ?? null, 'condition_min' in values ? 1 : 0, 'language' in values ? 1 : 0, 'notes' in values ? 1 : 0,
    'price_max' in values ? 1 : 0, 'price_max' in values ? 1 : 0]
);

// Many cards at once ({ card_ids: [...] }: the bulk bars, a set's selection),
// each merged as one card is. Every card is looked up first -- a write
// transaction must not wait on a provider -- and then all of them are written
// in one transaction. A card that cannot go on the list (no provider knows it,
// or it is from another game) is reported in `failed`, with the first refusal
// as `error`, and the rest are added anyway. Nothing added at all is a 400.
const addItems = route("Couldn't add the cards to the list", async (req, res) => {
  const body = req.body || {};
  const raw = body.card_ids;
  if (!Array.isArray(raw) || raw.length === 0) return res.status(400).json({ error: 'card_ids must be a non-empty list' });
  if (raw.length > BULK_MAX) return res.status(400).json({ error: `You can pick up to ${BULK_MAX} cards at a time` });
  if (raw.some(id => typeof id !== 'string' || !id.trim() || id.length > 200)) {
    return res.status(400).json({ error: 'card_ids must be card id strings' });
  }
  const qty = body.quantity_wanted === undefined ? 1 : parseQuantity(body.quantity_wanted);
  if (qty === null) return res.status(400).json({ error: 'quantity_wanted must be a whole number from 1 to 9999' });
  const { error, values } = itemFields(body);
  if (error) return res.status(400).json({ error });
  const ids = [...new Set(raw.map(id => id.trim()))];
  const list = await ownList(req.params.id, req.user.id);
  if (!list) return res.status(404).json({ error: "Couldn't find that list" });
  const accepted = [];
  const failed = [];
  let refusal = null;
  for (const cardId of ids) {
    const card = await ensureCard(cardId, req.user);
    let why = null;
    if (!card) why = `Couldn't find card ${cardId}`;
    else if (list.game && (card.game || cardApi.gameOf(card.id)) !== list.game) why = `This list only takes ${list.game} cards`;
    if (why) { failed.push(cardId); refusal = refusal || why; } else accepted.push(cardId);
  }
  if (accepted.length === 0) return res.status(400).json({ error: refusal, added: 0, failed });
  await db.withTransaction(async () => {
    for (const cardId of accepted) await mergeItem(list.id, cardId, qty, values);
    await touch(list.id);
  });
  res.status(201).json({ added: accepted.length, failed, error: refusal });
});

// Add a card ({ card_id }), or many ({ card_ids }, above). A card already on the
// list merges, so "add to list" twice means two copies wanted.
router.post('/lists/:id/items', route("Couldn't add the card to the list", async (req, res, next) => {
  const body = req.body || {};
  if (body.card_ids !== undefined) return addItems(req, res, next);
  const cardId = typeof body.card_id === 'string' ? body.card_id.trim() : '';
  if (!cardId) return res.status(400).json({ error: 'card_id is required' });
  const qty = body.quantity_wanted === undefined ? 1 : parseQuantity(body.quantity_wanted);
  if (qty === null) return res.status(400).json({ error: 'quantity_wanted must be a whole number from 1 to 9999' });
  const { error, values } = itemFields(body);
  if (error) return res.status(400).json({ error });
  const list = await ownList(req.params.id, req.user.id);
  if (!list) return res.status(404).json({ error: "Couldn't find that list" });
  const card = await ensureCard(cardId, req.user);
  if (!card) return res.status(404).json({ error: `Couldn't find card ${cardId}` });
  const cardGame = card.game || cardApi.gameOf(card.id);
  if (list.game && cardGame !== list.game) {
    return res.status(400).json({ error: `This list only takes ${list.game} cards` });
  }
  await mergeItem(list.id, cardId, qty, values);
  await touch(list.id);
  const item = await db.get(`SELECT * FROM card_list_items WHERE list_id = ? AND card_id = ?`, [list.id, cardId]);
  res.status(201).json(item);
}));

// Edit an item. quantity_wanted is absolute here (the number in the field).
router.put('/lists/:id/items/:itemId', route("Couldn't save the card", async (req, res) => {
  const body = req.body || {};
  const { error, values } = itemFields(body);
  if (error) return res.status(400).json({ error });
  if (body.quantity_wanted !== undefined) {
    const qty = parseQuantity(body.quantity_wanted);
    if (qty === null) return res.status(400).json({ error: 'quantity_wanted must be a whole number from 1 to 9999' });
    values.quantity_wanted = qty;
  }
  const list = await ownList(req.params.id, req.user.id);
  if (!list) return res.status(404).json({ error: "Couldn't find that list" });
  const cols = Object.keys(values);
  if (cols.length) {
    const result = await db.run(
      `UPDATE card_list_items SET ${cols.map(c => `${c} = ?`).join(', ')} WHERE id = ? AND list_id = ?`,
      [...cols.map(c => values[c]), req.params.itemId, list.id]
    );
    if (result.changes === 0) return res.status(404).json({ error: "That card isn't on this list anymore" });
    await touch(list.id);
  }
  const item = await db.get(`SELECT * FROM card_list_items WHERE id = ? AND list_id = ?`, [req.params.itemId, list.id]);
  if (!item) return res.status(404).json({ error: "That card isn't on this list anymore" });
  res.json(item);
}));

router.delete('/lists/:id/items/:itemId', route("Couldn't remove the card from the list", async (req, res) => {
  const list = await ownList(req.params.id, req.user.id);
  if (!list) return res.status(404).json({ error: "Couldn't find that list" });
  const result = await db.run(`DELETE FROM card_list_items WHERE id = ? AND list_id = ?`, [req.params.itemId, list.id]);
  if (result.changes === 0) return res.status(404).json({ error: "That card isn't on this list anymore" });
  await touch(list.id);
  res.json({ message: 'Card removed from list' });
}));

// "Got it": the copies an item still wants, into the collection. By default the
// missing ones (wanted less owned, at least one: "got it" on a card already
// covered means one more), in the item's language (any language: the card's own),
// at its minimum condition or Near Mint; the body may say otherwise for any of
// { quantity, printing, condition, purchase_price }. Through the add every screen
// uses (routes/collection addCardToCollection), so a finish the card's game lacks
// is refused and a copy added without a price paid gets the owner's default.
//
// On a wishlist an item the collection now covers has done its job and leaves the
// list. A buylist or a deck's missing list keeps it: those are records of a plan,
// read again later. `removed_item` is that item as it was, which is what a client's
// Undo posts back (with DELETE /collection/:id?trash=0 for each of `ids`).
router.post('/lists/:id/items/:itemId/acquire', route({ error: "Couldn't add the card", code: 'add_failed' }, async (req, res) => {
  const body = req.body || {};
  const given = (v) => v !== undefined && v !== null && v !== '';
  let quantity = null;
  if (given(body.quantity)) {
    quantity = parseQuantity(body.quantity);
    if (quantity === null) return res.status(400).json({ error: 'quantity must be a whole number from 1 to 9999' });
  }
  if (given(body.condition) && !CONDITIONS.includes(body.condition)) {
    return res.status(400).json({ error: `Invalid condition. One of: ${CONDITIONS.join(', ')}` });
  }
  const itemId = Number(req.params.itemId);
  if (!Number.isInteger(itemId) || itemId < 1) return res.status(404).json({ error: "That card isn't on this list anymore" });
  const collection = require('./collection');
  const list = await ownList(req.params.id, req.user.id);
  if (!list) return res.status(404).json({ error: "Couldn't find that list" });
  const [item] = await evaluatedItems(req.user.id, [list.id], { itemId });
  if (!item) return res.status(404).json({ error: "That card isn't on this list anymore" });

  const add = {
    card_id: item.card_id,
    quantity: quantity || Math.max(1, item.missing),
    condition: given(body.condition) ? body.condition : (item.condition_min || 'Near Mint'),
    language: item.language || item.card.language || 'English',
    game: item.card.game || cardApi.gameOf(item.card_id) || games.LEGACY_GAME,
    location_id: null,
  };
  if (given(body.printing)) add.printing = body.printing;
  if (given(body.purchase_price)) add.purchase_price = body.purchase_price;

  // The provider half of the add first: a write transaction must not wait on
  // the network (the deck's add below does the same).
  const resolvedCard = await collection.resolveCardForAdd(req.user, add);
  const { added, removed } = await db.withTransaction(async () => {
    const result = await collection.addCardToCollection(req.user, add, { resolvedCard });
    let gone = null;
    if (list.kind === 'wishlist') {
      // Counted again with the new copies, by the rules every list uses: a copy
      // added below the item's condition, or in another language, does not
      // cover it, and the item stays.
      const [after] = await evaluatedItems(req.user.id, [list.id], { itemId });
      if (after && after.missing === 0) {
        await db.run(`DELETE FROM card_list_items WHERE id = ? AND list_id = ?`, [itemId, list.id]);
        gone = {
          card_id: item.card_id, quantity_wanted: item.quantity_wanted, any_printing: item.any_printing ? 1 : 0,
          condition_min: item.condition_min || null, language: item.language || null, notes: item.notes || '',
          price_max: item.price_max, price_max_currency: item.price_max_currency,
        };
      }
    }
    await touch(list.id);
    return { added: result, removed: gone };
  });
  const copies = added.ids.length;
  res.status(201).json({
    message: `${item.card.name} added${copies === 1 ? '' : ` ×${copies}`}`,
    card_id: resolvedCard.cardId,
    added: copies,
    ids: added.ids,
    placement: added.placement,
    container_full: added.container_full,
    unplaced: added.unplaced,
    item_removed: !!removed,
    removed_item: removed,
  });
}));

// --- Deck actions ---

// The copies a deck needs that the collection does not hold, counted exactly as
// the deck page counts them (GET /decks/:id missing_qty): utils/deckAllocation's
// plan, so a deck that accepts any printing counts the user's other printings, a
// copy another checked-out deck holds is not there to be used, and the sideboard's
// cards are wanted with the deck's.
async function deckShortfall(deck, userId) {
  const availability = await deckAvailability(deck, userId);
  return [...availability.values()]
    .map(p => ({ card_id: p.card.card_id, missing: Math.min(9999, p.need) }))
    .filter(r => r.missing > 0);
}

const ownDeck = (deckId, userId) =>
  db.get(`SELECT * FROM decks WHERE id = ? AND user_id = ?`, [deckId, userId]);

// Create, or bring up to date, the deck's "missing" list: one item per card the
// deck needs more of, wanting exactly the shortfall. Rebuilding replaces the
// items, so a card bought since drops off instead of lingering.
router.post('/decks/:id/missing-list', route("Couldn't make the list", async (req, res) => {
  const deck = await ownDeck(req.params.id, req.user.id);
  if (!deck) return res.status(404).json({ error: "Couldn't find that deck" });
  const short = await deckShortfall(deck, req.user.id);

  let listId;
  let created = false;
  await db.withTransaction(async () => {
    let existing = await db.get(
      `SELECT id FROM card_lists WHERE user_id = ? AND deck_id = ? AND kind = 'missing' ORDER BY id LIMIT 1`,
      [req.user.id, deck.id]
    );
    // What the owner wrote on it stays in the trash when somebody helping makes it anew.
    if (existing && req.sharedWith) {
      await trashThing('list', existing.id, req.user.id);
      existing = null;
    }
    if (existing) {
      listId = existing.id;
      await db.run(`UPDATE card_lists SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [listId]);
      await db.run(`DELETE FROM card_list_items WHERE list_id = ?`, [listId]);
    } else {
      const result = await db.run(
        `INSERT INTO card_lists (user_id, name, kind, game, notes, deck_id) VALUES (?, ?, 'missing', ?, '', ?)`,
        [req.user.id, cleanText(`${deck.name} (missing)`, NAME_MAX), deck.game || null, deck.id]
      );
      listId = result.lastID;
      created = true;
    }
    for (const row of short) {
      await db.run(
        `INSERT INTO card_list_items (list_id, card_id, quantity_wanted) VALUES (?, ?, ?)`,
        [listId, row.card_id, row.missing]
      );
    }
  });
  res.status(created ? 201 : 200).json({
    list_id: listId, created, cards: short.length, copies: short.reduce((s, r) => s + r.missing, 0),
  });
}));

// "I bought this precon": every card in the deck into the collection, through
// the same add path and validation as POST /collection, in ONE transaction —
// all of it lands or none of it does.
//
// The provider half of that path (collection.resolveCardForAdd: hydrate, fetch,
// localize, learn the English name) runs first, outside the transaction: a write
// transaction must not wait on the network. Its results are handed to the add.
router.post('/decks/:id/add-to-collection', route("Couldn't add the deck to your collection", async (req, res) => {
  const body = req.body || {};
  const locationId = body.location_id == null || body.location_id === '' ? null : Number(body.location_id);
  if (locationId !== null && !(Number.isInteger(locationId) && locationId > 0)) {
    return res.status(400).json({ error: "Couldn't find that binder or box" });
  }
  const deck = await ownDeck(req.params.id, req.user.id);
  if (!deck) return res.status(404).json({ error: "Couldn't find that deck" });
  if (locationId !== null && !(await db.get(`SELECT id FROM locations WHERE id = ? AND user_id = ?`, [locationId, req.user.id]))) {
    return res.status(400).json({ error: "Couldn't find that binder or box" });
  }
  // The sideboard's copies too: they came in the box. A card in both boards is
  // one add of all its copies.
  const cards = await db.all(
    `SELECT dc.card_id, SUM(dc.quantity) AS quantity, cc.language, cc.game
       FROM deck_cards dc JOIN card_cache cc ON cc.id = dc.card_id
      WHERE dc.deck_id = ? GROUP BY dc.card_id ORDER BY cc.name COLLATE NOCASE`, [deck.id]
  );
  if (cards.length === 0) return res.status(400).json({ error: 'This deck has no cards' });

  const collection = require('./collection');
  const resolved = new Map();
  for (const c of cards) {
    const body = { card_id: c.card_id, game: c.game || cardApi.gameOf(c.card_id), language: c.language || 'English' };
    resolved.set(c.card_id, await collection.resolveCardForAdd(req.user, body));
  }

  const unplaced = [];
  let copies = 0;
  const batchId = newBatchId();
  await db.withTransaction(async () => {
    for (const c of cards) {
      const result = await collection.addCardToCollection(req.user, {
        card_id: c.card_id,
        quantity: c.quantity,
        language: c.language || 'English',
        game: c.game || cardApi.gameOf(c.card_id),
        location_id: locationId,
      }, { resolvedCard: resolved.get(c.card_id), batchId });
      copies += result.ids.length;
      if (result.container_full || result.rule_rejected) unplaced.push(c.card_id);
    }
  });
  res.json({
    message: `${copies} card${copies === 1 ? '' : 's'} added from ${deck.name}`,
    cards: cards.length,
    copies,
    // Cards a full or rule-restricted container could not take; they were
    // added to the unassigned pile instead, the same as a single add.
    unplaced: unplaced.length,
    // What an Undo takes back (utils/collectionHistory).
    history_batch: batchId,
  });
}));

// --- Card actions ---

// Which of the user's decks hold this card: the exact printing, or another
// printing of the same card (same game, same name — listOwnership.sameCard).
router.get('/cards/:id/decks', route("Couldn't load this card's decks", async (req, res) => {
  const card = await db.get(`SELECT id, name, printed_name, game FROM card_cache WHERE id = ?`, [req.params.id]);
  if (!card) return res.json([]);
  const game = card.game || cardApi.gameOf(card.id);
  const names = [card.name, card.printed_name].filter(Boolean).map(n => String(n).trim().toLowerCase());
  const rows = await db.all(
    `SELECT d.id AS deck_id, d.name AS deck_name, d.game AS deck_game, d.checked_out,
            dc.card_id, dc.quantity, cc.name, cc.printed_name, cc.game
       FROM deck_cards dc
       JOIN decks d ON d.id = dc.deck_id
       JOIN card_cache cc ON cc.id = dc.card_id
      WHERE d.user_id = ?
        AND (dc.card_id = ?
             OR lower(trim(cc.name)) IN (SELECT value FROM json_each(?))
             OR lower(trim(cc.printed_name)) IN (SELECT value FROM json_each(?)))`,
    [req.user.id, card.id, JSON.stringify(names), JSON.stringify(names)]
  );
  const decks = new Map();
  for (const r of rows) {
    const exact = r.card_id === card.id;
    if (!exact && !sameCard({ ...card, game }, r)) continue;
    if (!decks.has(r.deck_id)) {
      decks.set(r.deck_id, { deck_id: r.deck_id, name: r.deck_name, game: r.deck_game, checked_out: r.checked_out, exact_qty: 0, other_printings_qty: 0 });
    }
    decks.get(r.deck_id)[exact ? 'exact_qty' : 'other_printings_qty'] += r.quantity;
  }
  res.json([...decks.values()].sort((a, b) => a.name.localeCompare(b.name)));
}));

module.exports = router;
