// A full backup of one account: everything it owns, in one JSON file that
// restores onto any Bindarr — the same install, a fresh one, a phone running in
// device mode, or a server that phone is moving to.
//
// The CSV/JSON export in importExport.js is a card list for spreadsheets and other
// apps. It cannot rebuild an account: it has no decks, notes or sealed product, no
// binder pages or their filing rules, and it names each copy's location by text.
// This file holds the rows themselves.
//
// Restore REPLACES the account's collection, storage, decks, lists, notes and
// sealed product, and empties its trash: undoing an old delete would add the copies
// a second time. A merge would have to decide which of two binders called "Main Binder" a copy belongs in,
// and every way of guessing files cards somewhere their owner did not put them.
// Sealed recipes are the exception: shared, one per product (#168), so the file's
// are matched to the server's rather than replacing them (see the restore).
// Card data (card_cache, price history, product ids) is shared across accounts, so
// it is only ever added to, never overwritten: whatever the install already holds
// is at least as fresh as the backup's copy. And only an admin's restore adds it
// from the file. Everyone sees those rows, and a file can say anything: a member
// could otherwise plant a card with any name and image for every other account to
// find. A member's restore fetches each card the install lacks from the provider
// that minted its id instead, as an import does. (In device mode the phone's one
// account is the admin, so moving a phone to its owner's server keeps everything.)
//
// Ids are renumbered on the way in, because the restoring database has its own
// sequences, and every reference between the rows is remapped to match. Columns
// are copied by name, limited to the ones both the backup and this schema have, so
// a backup from an older or newer version restores what it can rather than failing.
// References are the exception: a column holding another row's id is remapped by
// the restore or written as NULL, never copied. The id is the source install's,
// so here it names nothing, or some other row; copied, it failed the whole
// restore on its foreign key wherever it named nothing.
//
// Trades and gifts between accounts, and trades recorded after the fact
// (routes/transfers.js), belong to both accounts, so neither one's backup carries
// them. A copy's link to the one that brought it in is kept only where this
// install holds that record as the restoring account's own receipt, which in
// practice means the same install; anywhere else the copy comes back without it.
// Deals with people outside Bindarr (routes/externalTransfers.js) are the
// account's own record, so they travel with it, renumbered like the rest.
'use strict';

const express = require('express');
const db = require('../db');
const cardApi = require('../utils/cardApi');
const { remapEntryJson } = require('../utils/saleEntry');
const { wantCards } = require('../utils/defaultWishlist');
const { boardOf } = require('../utils/deckBoards');
const { route, Refusal } = require('../utils/route');
const friendsBackup = require('../friends/backup');
const artBackup = require('../utils/binderArtBackup');
const { syncDeckAllocation } = require('../utils/deckAllocation');
const { insertRows } = require('../utils/insertRows');
const recipes = require('../utils/sealedRecipes');

const router = express.Router();

const FORMAT = 'bindarr-backup';
const VERSION = 1;
const CHUNK = 500;   // SQLite caps bound parameters per statement
// The most cards a member's restore asks the providers for, one request each:
// the row cap /import has (importExport.js MAX_IMPORT_ROWS), for the same reason.
// A file needing more is refused before the first request, not cut off midway.
const MAX_CARD_LOOKUPS = 5000;

// The account's deals with people outside Bindarr: whom, what and which way. A
// backup made before they existed has none of these sections (see the restore).
const EXTERNAL_TABLES = ['external_contacts', 'external_transactions', 'external_transaction_items'];

// The account's tags (and which copies carry them), saved collection views and
// each copy's history. A backup made before they existed has none of these
// sections, and the account's own then stay as they are, like the outside deals.
const ORGANIZER_TABLES = ['tags', 'collection_tags', 'saved_views', 'collection_events'];

// Every table a restore writes.
const RESTORED_TABLES = ['locations', 'compartments', 'compartment_assignments', 'collection', 'decks',
  'deck_cards', 'deck_allocations', 'notes', 'card_cache', 'price_history', 'tcgplayer_product', 'sealed_templates',
  'sealed_template_components', 'sealed_purchases', 'sealed_units', 'card_lists', 'card_list_items', 'planned_pockets',
  ...EXTERNAL_TABLES, ...ORGANIZER_TABLES];

// What a restore writes to `table`: the columns this schema has (not the id, which
// is renumbered, except card_cache's, which is the card's own), and which of them
// hold another row's id. Card ids are left out of those: they name shared card
// data, which the restore checks for itself before writing a row that names one.
async function shapeOf(table) {
  const cols = (await db.all(`PRAGMA table_info(${table})`)).map(c => c.name)
    .filter(c => c !== 'id' || table === 'card_cache');
  const refs = (await db.all(`PRAGMA foreign_key_list(${table})`))
    .filter(fk => fk.table !== 'card_cache')
    .map(fk => fk.from);
  return { table, cols, refs };
}

async function rowsWhereIn(table, column, values) {
  const out = [];
  for (let i = 0; i < values.length; i += CHUNK) {
    const part = values.slice(i, i + CHUNK);
    out.push(...await db.all(
      `SELECT * FROM ${table} WHERE ${column} IN (${part.map(() => '?').join(',')})`, part
    ));
  }
  return out;
}

router.get('/backup', route("Couldn't create a backup", async (req, res) => {
  const uid = req.user.id;
  const locations = await db.all(`SELECT * FROM locations WHERE user_id = ?`, [uid]);
  const compartments = await rowsWhereIn('compartments', 'location_id', locations.map(l => l.id));
  const assignments = await rowsWhereIn('compartment_assignments', 'compartment_id', compartments.map(c => c.id));
  const collection = await db.all(`SELECT * FROM collection WHERE user_id = ?`, [uid]);
  const decks = await db.all(`SELECT * FROM decks WHERE user_id = ?`, [uid]);
  const deckCards = await rowsWhereIn('deck_cards', 'deck_id', decks.map(d => d.id));
  const notes = await db.all(`SELECT * FROM notes WHERE user_id = ?`, [uid]);
  const sealedPurchases = await db.all(`SELECT * FROM sealed_purchases WHERE user_id = ?`, [uid]);
  const sealedUnits = await rowsWhereIn('sealed_units', 'purchase_id', sealedPurchases.map(p => p.id));
  // The recipes this account made, and the ones its purchases follow, whoever made
  // them: recipes are shared, one per product (#168), and a restore maps each onto
  // the server's own recipe for that product, or creates it where there is none.
  const sealedTemplates = await db.all(
    `SELECT * FROM sealed_templates
      WHERE user_id = ? OR id IN (SELECT template_id FROM sealed_purchases WHERE user_id = ?)
      ORDER BY id`,
    [uid, uid]
  );
  const sealedComponents = await rowsWhereIn('sealed_template_components', 'template_id', sealedTemplates.map(t => t.id));
  const lists = await db.all(`SELECT * FROM card_lists WHERE user_id = ?`, [uid]);
  const listItems = await rowsWhereIn('card_list_items', 'list_id', lists.map(l => l.id));
  const plannedPockets = await db.all(`SELECT * FROM planned_pockets WHERE user_id = ?`, [uid]);
  // In the order they were made: a restore renumbers rows in file order, and the
  // deal history breaks ties between deals made the same second by id.
  const contacts = await db.all(`SELECT * FROM external_contacts WHERE user_id = ? ORDER BY id`, [uid]);
  const deals = await db.all(`SELECT * FROM external_transactions WHERE user_id = ? ORDER BY id`, [uid]);
  const dealItems = (await rowsWhereIn('external_transaction_items', 'transaction_id', deals.map(d => d.id)))
    .sort((a, b) => a.id - b.id);
  const tags = await db.all(`SELECT * FROM tags WHERE user_id = ? ORDER BY id`, [uid]);
  const collectionTags = await rowsWhereIn('collection_tags', 'collection_id', collection.map(c => c.id));
  const savedViews = await db.all(`SELECT * FROM saved_views WHERE user_id = ? ORDER BY position, id`, [uid]);
  // With the name of whoever did it, where that was not the owner.
  const events = await db.all(
    `SELECT e.*, a.actor_name AS by_name FROM collection_events e
       LEFT JOIN collection_event_actors a ON a.event_id = e.id WHERE e.user_id = ? ORDER BY e.id`, [uid]
  );
  // Which copies each deck that is out holds.
  const allocations = await rowsWhereIn('deck_allocations', 'deck_id', decks.map(d => d.id));

  // The cards those rows name, so the backup restores onto an install that has
  // never cached them — a new phone, or a server that has never seen this game.
  const cardIds = [...new Set([
    ...collection.map(c => c.card_id), ...deckCards.map(d => d.card_id),
    ...sealedComponents.map(c => c.card_id).filter(Boolean),
    ...listItems.map(i => i.card_id), ...plannedPockets.map(p => p.card_id),
  ])];
  // The custom cards this account typed in go too, held or not: no provider can
  // give them back. `mine` rather than the creator's id, which only means
  // something on this install.
  const made = await db.all(`SELECT card_id FROM custom_cards WHERE created_by = ?`, [uid]);
  for (const { card_id } of made) if (!cardIds.includes(card_id)) cardIds.push(card_id);
  const customCards = (await rowsWhereIn('custom_cards', 'card_id', cardIds))
    .map(r => ({ card_id: r.card_id, created_at: r.created_at, mine: r.created_by === uid }));
  const cards = await rowsWhereIn('card_cache', 'id', cardIds);
  const priceHistory = await rowsWhereIn('price_history', 'card_id', cardIds);
  const products = await rowsWhereIn('tcgplayer_product', 'card_id', cardIds);

  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Disposition', `attachment; filename=bindarr_backup_${stamp}.json`);
  res.json({
    format: FORMAT,
    version: VERSION,
    app_version: require('../../package.json').version,
    exported_at: new Date().toISOString(),
    data: {
      locations, compartments, compartment_assignments: assignments, collection,
      decks, deck_cards: deckCards, deck_allocations: allocations, notes,
      ...(await artBackup.dump(uid)),
      sealed_templates: sealedTemplates, sealed_template_components: sealedComponents,
      sealed_purchases: sealedPurchases, sealed_units: sealedUnits,
      card_lists: lists, card_list_items: listItems, planned_pockets: plannedPockets,
      external_contacts: contacts, external_transactions: deals, external_transaction_items: dealItems,
      tags, collection_tags: collectionTags, saved_views: savedViews, collection_events: events,
      card_cache: cards, price_history: priceHistory, tcgplayer_product: products, custom_cards: customCards,
      friends: req.user.via_api_key ? null : await friendsBackup.dump(uid),   // holds the account's key
    },
  });
}));

// One row as this schema takes it: only the columns it has (`shape`, from shapeOf),
// some overridden. A reference the caller does not override would carry the
// source install's id across, so it is written as NULL (top of this file).
function valuesFor(shape, row, overrides = {}) {
  const values = { ...row };
  for (const ref of shape.refs) values[ref] = null;
  Object.assign(values, overrides);
  return Object.fromEntries(shape.cols.filter(c => c in values).map(c => [c, values[c]]));
}

// Rows from valuesFor, in as few statements as they fit (utils/insertRows.js).
// Answers their new ids, for a plain INSERT.
const insertAll = (shape, rows, verb) => insertRows(shape.table, rows, verb);
const insert = async (shape, row, overrides, verb) => (await insertAll(shape, [valuesFor(shape, row, overrides)], verb))[0];

// A copy's link to the record of how it came in: a trade or gift between two
// accounts, a trade recorded after the fact, or (from a backup without the
// account's outside deals, which then stay as they are) one of those deals. Kept
// when this install holds that record as the restoring account's own receipt;
// otherwise the id is another install's, or names someone else's trade, and the
// copy comes back without the link rather than failing the restore over it.
const RECEIPTS = {
  transfer: `SELECT 1 FROM user_transfer_items WHERE id = ? AND to_user_id = ?`,
  historical: `SELECT 1 FROM historical_trade_items WHERE id = ? AND to_user_id = ?`,
  external: `SELECT 1 FROM external_transaction_items i JOIN external_transactions t ON t.id = i.transaction_id
              WHERE i.id = ? AND t.user_id = ?`,
};

async function ownReceipt(kind, id, uid) {
  if (!Number.isSafeInteger(id)) return null;
  return (await db.get(RECEIPTS[kind], [id, uid])) ? id : null;
}

const isBackup = (b) => b && b.format === FORMAT && b.data && typeof b.data === 'object';

// Every card id the account's own rows name.
function referencedCardIds(list) {
  return [...new Set([
    ...list('collection').map(r => r && r.card_id),
    ...list('deck_cards').map(r => r && r.card_id),
    ...list('card_list_items').map(r => r && r.card_id),
    ...list('planned_pockets').map(r => r && r.card_id),
    ...list('sealed_template_components').map(r => r && r.card_id),
  ].filter(id => typeof id === 'string' && id))];
}

// The ids in `ids` that card_cache holds.
async function cachedCardIds(ids) {
  const known = new Set();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    for (const row of await db.all(`SELECT id FROM card_cache WHERE id IN (${part.map(() => '?').join(',')})`, part)) {
      known.add(row.id);
    }
  }
  return known;
}

// Bring each card the install does not hold into card_cache from its provider.
// Before the transaction, never inside it: the connection lock is held for a
// transaction's whole callback, and every other request would wait on the network.
// One at a time, as an import does, since the providers rate-limit. A card no
// provider has stays missing, and the rows naming it are skipped.
async function fetchMissingCards(ids, user) {
  let fetched = 0;
  let missing = 0;
  for (const id of ids) {
    if (await db.get(`SELECT 1 FROM card_cache WHERE id = ?`, [id])) continue;
    const card = await cardApi.getCardById(id, { tcgApiKey: user.tcg_api_key }).catch(() => null);
    if (card && await db.get(`SELECT 1 FROM card_cache WHERE id = ?`, [id])) fetched++;
    else missing++;
  }
  return { fetched, missing };
}

// A refusal the client can act on, thrown from inside the transaction so that
// nothing it already did is kept.

// Counted against the import budget by server.js before the body is parsed.
router.post('/backup/restore', route('Restore failed. Nothing was changed.', async (req, res) => {
  const backup = req.body && req.body.backup;
  if (!isBackup(backup)) {
    return res.status(400).json({ error: "That's not a Bindarr backup" });
  }
  if (!(backup.version <= VERSION)) {
    return res.status(400).json({ error: 'This backup is from a newer Bindarr. Update this one first.' });
  }
  const list = (key) => (Array.isArray(backup.data[key]) ? backup.data[key] : []);
  const uid = req.user.id;
  const trusted = req.user.role === 'admin';
  // A backup made before outside deals were recorded says nothing about them, so
  // the account's own stay as they are; one that has them replaces them.
  const hasDeals = EXTERNAL_TABLES.some(t => Array.isArray(backup.data[t]));
  const has = (key) => Array.isArray(backup.data[key]);

  let fetchedCards = null;
  if (!trusted) {
    const ids = referencedCardIds(list);
    const cached = await cachedCardIds(ids);
    const uncached = ids.filter(id => !cached.has(id));
    if (uncached.length > MAX_CARD_LOOKUPS) {
      return res.status(413).json({
        error: `This backup has ${uncached.length} cards this server doesn't know yet. The limit is ${MAX_CARD_LOOKUPS}. An admin can restore it for you.`,
        code: 'restore_too_many_cards',
        params: { count: uncached.length, max: MAX_CARD_LOOKUPS },
      });
    }
    fetchedCards = await fetchMissingCards(uncached, req.user);
  }
  const shape = {};
  for (const t of RESTORED_TABLES) shape[t] = await shapeOf(t);
  const counts = {};
  const art = await artBackup.prepare(uid, backup.data);
  const written = [];   // artwork files, to remove again if nothing is kept

  const replace = () => db.withTransaction(async () => {
    // Replacing the account's sealed purchases deletes their units, and a unit
    // another account has claimed is that account's box. sealed.js refuses to
    // delete such a purchase; a restore, which deletes all of them, is refused
    // for the same reason.
    const claimedByOthers = await db.get(
      `SELECT 1 FROM sealed_units u JOIN sealed_purchases p ON p.id = u.purchase_id
        WHERE p.user_id = ? AND u.claimed_by_user_id IS NOT NULL AND u.claimed_by_user_id != ? LIMIT 1`,
      [uid, uid]
    );
    if (claimedByOthers) {
      throw new Refusal(409,
        "Can't restore this backup. Other users have claimed some of your sealed products and would lose them.",
        'restore_claimed_units');
    }

    // Shared card data first, from an admin's file only (top of this file): the
    // collection's card_id references card_cache.
    for (const [table, key] of [['card_cache', 'id'], ['price_history', 'card_id'], ['tcgplayer_product', 'card_id']]) {
      if (!trusted) break;
      await insertAll(shape[table], list(table).filter(r => r && r[key]).map(r => valuesFor(shape[table], r)), 'INSERT OR IGNORE');
    }
    // Which of the cards the file names this install holds now.
    const known = await cachedCardIds([...new Set([
      ...referencedCardIds(list), ...(trusted ? list('custom_cards') : []).map(r => r && r.card_id).filter(Boolean),
    ])]);
    const cardKnown = (id) => known.has(id);

    // Who made each custom card, and the sets they are in.
    for (const row of trusted ? list('custom_cards') : []) {
      if (!row || !cardKnown(row.card_id)) continue;
      await db.run(`INSERT OR IGNORE INTO custom_cards (card_id, created_by, created_at) VALUES (?, ?, ?)`,
        [row.card_id, row.mine ? uid : null, row.created_at]);
    }
    const customSets = new Set((trusted ? list('card_cache') : [])
      .filter(c => c && c.game === 'custom' && c.set_id).map(c => c.set_id));
    for (const setId of customSets) await require('../customApi').syncSet(setId);

    const keptArt = await artBackup.keep(uid, art);

    // Then out with this account's own rows. Compartments and their filing rules
    // go with their locations (ON DELETE CASCADE); deck cards with their decks;
    // units with their purchases, list items with their lists, deal items with
    // their deals. Not the recipes it made: those are shared (below).
    await db.run(`DELETE FROM card_lists WHERE user_id = ?`, [uid]);
    await db.run(`DELETE FROM collection WHERE user_id = ?`, [uid]);
    await db.run(`DELETE FROM sealed_purchases WHERE user_id = ?`, [uid]);
    await db.run(`DELETE FROM decks WHERE user_id = ?`, [uid]);
    await db.run(`DELETE FROM notes WHERE user_id = ?`, [uid]);
    await db.run(`DELETE FROM locations WHERE user_id = ?`, [uid]);
    await db.run(`DELETE FROM collection_trash WHERE user_id = ?`, [uid]);
    await db.run(`DELETE FROM trash_items WHERE user_id = ?`, [uid]);
    if (hasDeals) {
      await db.run(`DELETE FROM external_transactions WHERE user_id = ?`, [uid]);
      await db.run(`DELETE FROM external_contacts WHERE user_id = ?`, [uid]);
    }
    if (has('tags')) await db.run(`DELETE FROM tags WHERE user_id = ?`, [uid]);
    if (has('saved_views')) await db.run(`DELETE FROM saved_views WHERE user_id = ?`, [uid]);
    if (has('collection_events')) await db.run(`DELETE FROM collection_events WHERE user_id = ?`, [uid]);

    const locMap = new Map();
    for (const row of list('locations')) {
      locMap.set(row.id, await insert(shape.locations, row, { user_id: uid }));
    }
    const compMap = new Map();
    for (const row of list('compartments')) {
      const locationId = locMap.get(row.location_id);
      if (locationId == null) continue;
      compMap.set(row.id, await insert(shape.compartments, row, { location_id: locationId }));
    }
    for (const row of list('compartment_assignments')) {
      const compartmentId = compMap.get(row.compartment_id);
      if (compartmentId == null) continue;
      await insert(shape.compartment_assignments, row, { compartment_id: compartmentId }, 'INSERT OR IGNORE');
    }
    const artMissing = await artBackup.restore(uid, art, {
      kept: keptArt, compMap, locations: list('locations'), compartments: list('compartments'), written,
    });

    // Planned pockets went with the old pages, and come back onto the new ones.
    for (const row of list('planned_pockets')) {
      const compartmentId = compMap.get(row.compartment_id);
      if (compartmentId == null || !(await cardKnown(row.card_id))) continue;
      await insert(shape.planned_pockets, row, { user_id: uid, compartment_id: compartmentId }, 'INSERT OR IGNORE');
    }

    // Sealed product before the collection, whose copies can name the unit they
    // were opened from. A purchase that was itself opened out of another unit
    // points at that unit, which only exists once every purchase's units do.
    //
    // Recipes first, which the purchases follow. A recipe is shared, one per
    // product and game (#168), and other accounts' purchases follow it too, so a
    // restore never deletes or changes one, whoever made it. Each recipe in the
    // file is the server's own recipe for that product, by the identity its
    // unique indexes give it, where there is one; only a product with none gets
    // the file's recipe, components and all, as the restorer's.
    //
    // A recipe the app would not have saved (too much in it, or a product inside
    // itself) is left out. Where the server's recipe is another member's, the
    // purchase keeps the contents the file has for it, as its buyer knew them.
    const templateMap = new Map();
    const fileParts = new Map();
    for (const row of list('sealed_template_components')) {
      if (row.card_id && !cardKnown(row.card_id)) continue;
      if (!fileParts.has(row.template_id)) fileParts.set(row.template_id, []);
      fileParts.get(row.template_id).push(row);
    }
    const seenParts = new Map();
    const graph = list('sealed_templates').length ? await recipes.recipeGraph() : null;
    for (const row of list('sealed_templates')) {
      const game = row.game || 'pokemon';
      const same = row.product_id != null
        ? await db.get(`SELECT id, user_id FROM sealed_templates WHERE game = ? AND product_id = ?`, [game, row.product_id])
        : await db.get(
          `SELECT id, user_id FROM sealed_templates WHERE game = ? AND product_id IS NULL AND product_name = ? COLLATE NOCASE`,
          [game, row.product_name]
        );
      const parts = fileParts.get(row.id) || [];
      const fits = recipes.withinLimits(parts);
      if (same) {   // an existing recipe keeps its own contents
        templateMap.set(row.id, same.id);
        if (fits && !(await recipes.trusts(uid, same))) seenParts.set(row.id, recipes.seenJson(parts));
        continue;
      }
      if (!fits || graph.loops(row.product_id, row.product_name, game, null, parts)) continue;
      const templateId = await insert(shape.sealed_templates, row, { user_id: uid, game });
      templateMap.set(row.id, templateId);
      for (const part of parts) await insert(shape.sealed_template_components, part, { template_id: templateId });
      graph.add({ id: templateId, product_id: row.product_id, product_name: row.product_name, game }, parts);
    }
    const recipeSeenOf = (row) => {
      const kept = (recipes.readSeen(row.recipe_seen) || []).filter(c => !c.card_id || cardKnown(c.card_id));
      return kept.length ? recipes.seenJson(kept) : seenParts.get(row.template_id) ?? null;
    };
    const purchaseMap = new Map();
    for (const row of list('sealed_purchases')) {
      purchaseMap.set(row.id, await insert(shape.sealed_purchases, row, {
        user_id: uid,
        template_id: row.template_id == null ? null : (templateMap.get(row.template_id) ?? null),
        recipe_seen: recipeSeenOf(row),
        source_unit_id: null,
      }));
    }
    // A unit's claim names an account on the install the file came from. Only
    // the file owner's own claim means anything here, and it becomes the
    // restorer's; any other is dropped. Copied as written, a member's file
    // could put a box into whichever account it named.
    const fileOwnerOf = new Map(list('sealed_purchases').map(p => [p && p.id, p && p.user_id]));
    const unitMap = new Map();
    for (const row of list('sealed_units')) {
      const purchaseId = purchaseMap.get(row.purchase_id);
      if (purchaseId == null) continue;
      const fileOwner = fileOwnerOf.get(row.purchase_id);
      const ownClaim = row.claimed_by_user_id != null && fileOwner != null && Number(row.claimed_by_user_id) === Number(fileOwner);
      unitMap.set(row.id, await insert(shape.sealed_units, row, {
        purchase_id: purchaseId,
        claimed_by_user_id: ownClaim ? uid : null,
      }));
    }
    // What came out of what, unless the file has a box come out of itself.
    const purchaseOfUnit = new Map(list('sealed_units').map(u => [u && u.id, u && u.purchase_id]));
    const sourceOf = new Map(list('sealed_purchases').map(p => [p && p.id, p && p.source_unit_id != null ? purchaseOfUnit.get(p.source_unit_id) : null]));
    const outOfItself = (id) => {
      const seen = new Set();
      for (let at = sourceOf.get(id); at != null && !seen.has(at); at = sourceOf.get(at)) {
        if (at === id) return true;
        seen.add(at);
      }
      return false;
    };
    for (const row of list('sealed_purchases')) {
      const unitId = row.source_unit_id == null || outOfItself(row.id) ? null : unitMap.get(row.source_unit_id);
      if (unitId != null) await db.run(`UPDATE sealed_purchases SET source_unit_id = ? WHERE id = ?`, [unitId, purchaseMap.get(row.id)]);
    }

    // The account's outside deals, after the units their items name and before
    // the copies, which name the item that brought them in. Which copy an item
    // gave away or brought in is filled in once the copies are back, below.
    const contactMap = new Map();
    const dealMap = new Map();
    const dealItemMap = new Map();
    if (hasDeals) {
      for (const row of list('external_contacts')) {
        // Names are unique per account, ignoring case: a second "Sam" is the first.
        const same = await db.get(`SELECT id FROM external_contacts WHERE user_id = ? AND name = ? COLLATE NOCASE`, [uid, row.name]);
        contactMap.set(row.id, same ? same.id : await insert(shape.external_contacts, row, { user_id: uid }));
      }
      for (const row of list('external_transactions')) {
        dealMap.set(row.id, await insert(shape.external_transactions, row, {
          user_id: uid,
          contact_id: row.contact_id == null ? null : (contactMap.get(row.contact_id) ?? null),
        }));
      }
      for (const row of list('external_transaction_items')) {
        const dealId = dealMap.get(row.transaction_id);
        if (dealId == null) continue;
        dealItemMap.set(row.id, await insert(shape.external_transaction_items, row, {
          transaction_id: dealId,
          source_sealed_unit_id: row.source_sealed_unit_id == null ? null : (unitMap.get(row.source_sealed_unit_id) ?? null),
          entry_json: row.entry_json == null ? null : remapEntryJson(row.entry_json, unitMap, purchaseMap),
        }));
      }
    }

    // A copy whose card the backup could not supply would break the card_cache
    // foreign key; it is skipped and counted rather than failing the restore.
    //
    // A backup from before the collection's wishlist was retired holds wanted
    // cards as rows with list_type 'wishlist'. Those are not copies: they go on
    // the default Wishlist below, once the backup's own lists are back.
    let skipped = 0;
    let copies = 0;
    const wanted = [];
    const copyMap = new Map();
    const fileIds = [];
    const copyRows = [];
    for (const row of list('collection')) {
      if (!cardKnown(row.card_id)) { skipped++; continue; }
      if (row.list_type === 'wishlist') {
        wanted.push({ card_id: row.card_id, quantity: row.quantity, notes: row.notes, added_at: row.added_at });
        continue;
      }
      fileIds.push(row.id);
      copyRows.push(valuesFor(shape.collection, row, {
        user_id: uid,
        list_type: 'collection',
        location_id: row.location_id == null ? null : (locMap.get(row.location_id) ?? null),
        compartment_id: row.compartment_id == null ? null : (compMap.get(row.compartment_id) ?? null),
        sealed_unit_id: row.sealed_unit_id == null ? null : (unitMap.get(row.sealed_unit_id) ?? null),
        acquired_via_transfer_item_id: await ownReceipt('transfer', row.acquired_via_transfer_item_id, uid),
        acquired_via_historical_trade_item_id: await ownReceipt('historical', row.acquired_via_historical_trade_item_id, uid),
        acquired_via_external_item_id: hasDeals
          ? (row.acquired_via_external_item_id == null ? null : (dealItemMap.get(row.acquired_via_external_item_id) ?? null))
          : await ownReceipt('external', row.acquired_via_external_item_id, uid),
      }));
      copies++;
    }
    (await insertAll(shape.collection, copyRows)).forEach((id, i) => copyMap.set(fileIds[i], id));
    for (const row of list('external_transaction_items')) {
      const itemId = dealItemMap.get(row.id);
      const copyId = row.source_collection_id == null ? null : copyMap.get(row.source_collection_id);
      if (itemId != null && copyId != null) {
        await db.run(`UPDATE external_transaction_items SET source_collection_id = ? WHERE id = ?`, [copyId, itemId]);
      }
    }

    // Tags, then which restored copies carry them. A backup without tags keeps the
    // account's own (their copies, replaced above, carried them away).
    const tagMap = new Map();
    for (const row of list('tags')) {
      if (!row || typeof row.name !== 'string') continue;
      tagMap.set(row.id, await insert(shape.tags, row, { user_id: uid }));
    }
    await insertAll(shape.collection_tags, list('collection_tags').flatMap((row) => {
      const copyId = copyMap.get(row && row.collection_id);
      const tagId = tagMap.get(row && row.tag_id);
      return copyId == null || tagId == null ? [] : [valuesFor(shape.collection_tags, row, { collection_id: copyId, tag_id: tagId })];
    }), 'INSERT OR IGNORE');
    for (const row of list('saved_views')) {
      if (!row || typeof row.name !== 'string' || typeof row.config !== 'string') continue;
      await insert(shape.saved_views, row, { user_id: uid }, 'INSERT OR IGNORE');
    }
    // A copy's history follows it to its new id. Events of copies the backup does
    // not hold (deleted before it was made) have nothing to belong to and stay out;
    // none of it can be undone across a restore, so the batches go.
    const kept = list('collection_events').filter(row => copyMap.get(row && row.entry_id) != null);
    const eventIds = await insertAll(shape.collection_events, kept.map(row => valuesFor(shape.collection_events, row, {
      user_id: uid, entry_id: copyMap.get(row.entry_id), batch_id: null,
    })));
    // Whoever helped is named, and no more: their account is another install's.
    await insertRows('collection_event_actors', kept.flatMap((row, i) => (typeof row.by_name === 'string' && row.by_name
      ? [{ event_id: eventIds[i], actor_id: null, actor_name: row.by_name.slice(0, 200) }] : [])));
    const deckMap = new Map();
    for (const row of list('decks')) {
      deckMap.set(row.id, await insert(shape.decks, row, { user_id: uid }));
    }
    // A card's board comes back as it was. A backup from before sideboards has
    // none, and every card in it was the main deck's; a board this schema does
    // not know is read as the main deck rather than losing the card to the CHECK.
    await insertAll(shape.deck_cards, list('deck_cards').flatMap((row) => {
      const deckId = deckMap.get(row.deck_id);
      return deckId == null || !cardKnown(row.card_id)
        ? [] : [valuesFor(shape.deck_cards, row, { deck_id: deckId, board: boardOf(row.board) })];
    }), 'INSERT OR IGNORE');
    // What the decks that are out hold. A backup from before this was in the file
    // takes free copies as a checkout would, and a deck that finds none is returned
    // rather than left out with nothing.
    if (has('deck_allocations')) {
      await insertAll(shape.deck_allocations, list('deck_allocations').flatMap((row) => {
        const entryId = copyMap.get(row && row.entry_id);
        const deckId = deckMap.get(row && row.deck_id);
        return entryId == null || deckId == null
          ? [] : [valuesFor(shape.deck_allocations, row, { entry_id: entryId, deck_id: deckId })];
      }), 'INSERT OR IGNORE');
    } else {
      const out = await db.all(`SELECT id FROM decks WHERE user_id = ? AND checked_out = 1 ORDER BY checked_out_at IS NULL, checked_out_at, id`, [uid]);
      for (const { id } of out) {
        await syncDeckAllocation(id, uid);
      }
    }
    await db.run(
      `UPDATE decks SET checked_out = 0, checked_out_at = NULL
        WHERE user_id = ? AND checked_out = 1 AND NOT EXISTS (SELECT 1 FROM deck_allocations WHERE deck_id = decks.id)`,
      [uid]
    );
    // Lists after decks: a deck's missing-cards list points at the deck. Items
    // naming a card the backup could not supply are skipped, as copies are.
    const listMap = new Map();
    for (const row of list('card_lists')) {
      listMap.set(row.id, await insert(shape.card_lists, row, {
        user_id: uid,
        deck_id: row.deck_id == null ? null : (deckMap.get(row.deck_id) ?? null),
      }));
    }
    await insertAll(shape.card_list_items, list('card_list_items').flatMap((row) => {
      const listId = listMap.get(row.list_id);
      return listId == null || !cardKnown(row.card_id) ? [] : [valuesFor(shape.card_list_items, row, { list_id: listId })];
    }), 'INSERT OR IGNORE');
    const onWishlist = wanted.length ? await wantCards(uid, wanted) : null;
    for (const row of list('notes')) {
      await insert(shape.notes, row, { user_id: uid });
    }

    Object.assign(counts, {
      cards: copies,
      ...(onWishlist ? { wishlisted: onWishlist.added + onWishlist.merged } : {}),
      skipped,
      locations: locMap.size,
      decks: deckMap.size,
      lists: listMap.size,
      notes: list('notes').length,
      sealed: purchaseMap.size,
      external_deals: dealMap.size,
      ...(await friendsBackup.restore(uid, backup.data.friends)),
      ...(fetchedCards ? { fetched_cards: fetchedCards.fetched } : {}),
      ...(artMissing ? { art_missing: artMissing } : {}),
    });
  });
  try {
    await replace();
  } catch (err) {
    for (const id of written) require('../utils/binderArtStore').remove(uid, id);
    throw err;
  }

  // The in-memory set order compartment sorting reads may now be missing sets
  // the restored cards belong to; cheap to reload.
  await require('../utils/compartmentSort').loadSetsCache(db).catch(() => {});
  res.json({ message: 'Backup restored', ...counts });
}));

module.exports = router;
module.exports.FORMAT = FORMAT;
