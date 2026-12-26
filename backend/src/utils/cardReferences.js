// What refers to a card, and taking back card rows nothing refers to.
//
// For a module that wrote card_cache rows a provider no longer serves: the
// TCGplayer fallbacks for Pokémon (pokemonTcgplayer.js) and Riftbound
// (riftboundTcgplayer.js), once the real provider covers the set or TCGplayer
// drops it. A card someone holds, decks, lists, keeps in a sealed recipe or traded
// stays exactly as it was; the rest go, with the rows that only described them.
//
// What refers to a card is read from the database itself: every table with a
// `card_id` column other than the rows that only describe a card. A table added
// later counts without anyone remembering to list it here. A failed read throws
// rather than counting as "nothing refers to it": that would delete a card someone
// owns.
//
// Some references sit under another name or inside JSON (a trade's snapshot of a
// card, a copy's history). Those cannot be found from the database, so they are
// listed below, and test/cardreferences.test.js fails for a new column that might
// name a card and is in none of the lists.
'use strict';

const db = require('../db');

const DESCRIBING_ROWS = ['price_history', 'tcgplayer_product', 'notification_price_state', 'notification_target_state', 'custom_cards'];

// Columns holding a card id, and columns holding JSON with card ids somewhere in it.
const CARD_ID_COLUMNS = {
  collection: ['card_id'],
  collection_trash: ['card_id'],
  collection_events: ['card_id'],
  deck_cards: ['card_id'],
  decks: ['cover_card_id'],
  deck_allocations: ['card_id'],
  card_list_items: ['card_id'],
  planned_pockets: ['card_id'],
  sealed_template_components: ['card_id'],
  historical_trade_items: ['card_id'],
  compartment_assignments: ['filter_value'],
  // Only for a backup: taking a card back from the live database takes its price
  // alert state with it (DESCRIBING_ROWS).
  notification_price_state: ['card_id'],
  notification_target_state: ['card_id'],
  // The card-id migration's journal, which its undo reads.
  pokemon_id_migration_log: ['old_id', 'new_id'],
  pokemon_id_migration_undo: ['old_id', 'new_id', 'ref'],
};
const CARD_JSON_COLUMNS = {
  collection_trash: ['row_json', 'links_json'],
  trash_items: ['rows_json'],
  collection_events: ['changes'],
  user_transfer_items: ['item_snapshot'],
  historical_trade_items: ['item_snapshot'],
  external_transaction_items: ['item_snapshot', 'entry_json'],
  pokemon_id_migration_undo: ['data'],
  compartments: ['rule_config'],
  locations: ['rule_config', 'fixed_slots'],
  saved_views: ['config'],
};
// Columns that name cards, or look as if they might, and hold nothing of a user's:
// what only describes a card, caches that are fetched again, and what a client was once told.
const NOT_REFERENCES = {
  price_history: ['card_id'],
  tcgplayer_product: ['card_id'],
  custom_cards: ['card_id'],
  set_listings: ['card_ids'],
  tcgcsv_cache: ['results_json'],
  sent_changes: ['answer_json'],
};
const quoteName = (name) => `"${String(name).replace(/"/g, '""')}"`;
// Bound parameters per statement: under the 999 older SQLite allows.
const CHUNK = 400;

async function referencingTables() {
  const tables = await db.all(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`);
  const out = [];
  for (const { name } of tables) {
    if (name === 'card_cache' || DESCRIBING_ROWS.includes(name)) continue;
    const columns = await db.all(`PRAGMA table_info(${quoteName(name)})`);
    if (columns.some(c => c.name === 'card_id')) out.push(name);
  }
  return out;
}

// Every [table, column] that may name a card, as { plain, json }: the lists above,
// plus any card_id column or foreign key to card_cache they miss, so that a table
// nobody listed still keeps its cards. `query` runs SQL on the database to read.
async function referenceColumns(query) {
  const plain = [];
  const json = [];
  const tables = await query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'card_cache' AND name NOT LIKE 'card\\_name%' ESCAPE '\\'`);
  for (const { name } of tables) {
    const columns = (await query(`PRAGMA table_info(${quoteName(name)})`)).map(c => c.name);
    const foreign = (await query(`PRAGMA foreign_key_list(${quoteName(name)})`)).filter(f => f.table === 'card_cache').map(f => f.from);
    for (const column of columns) {
      if ((CARD_JSON_COLUMNS[name] || []).includes(column)) json.push([name, column]);
      else if ((CARD_ID_COLUMNS[name] || []).includes(column) ||
        ((column === 'card_id' || foreign.includes(column)) && !(NOT_REFERENCES[name] || []).includes(column))) plain.push([name, column]);
    }
  }
  return { plain, json };
}

// The text values anywhere inside a JSON column (or nothing where it is not JSON).
const jsonValues = (table, column) =>
  `SELECT j.value AS id FROM ${quoteName(table)} t, json_tree(CASE WHEN json_valid(t.${quoteName(column)}) THEN t.${quoteName(column)} END) j WHERE j.type = 'text'`;

// Of `ids`, the ones some table in `tables` refers to.
async function referencedIds(ids, tables) {
  const owned = new Set();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const marks = chunk.map(() => '?').join(',');
    for (const table of tables) {
      const refs = await db.all(`SELECT DISTINCT card_id FROM ${quoteName(table)} WHERE card_id IN (${marks})`, chunk);
      for (const r of refs) owned.add(r.card_id);
    }
  }
  // Named inside JSON: one pass over each such column for all the ids at once.
  const { json } = await referenceColumns(db.all);
  const wanted = JSON.stringify(ids);
  for (const [table, column] of json) {
    const refs = await db.all(`${jsonValues(table, column)} AND j.value IN (SELECT value FROM json_each(?))`, [wanted]);
    for (const r of refs) owned.add(r.id);
  }
  return owned;
}

// Delete the cards of `ids` that nothing refers to, with the rows that only
// described them. Call it inside the transaction that worked out `ids`, so a card
// added to a collection between the two is never deleted from under it; `tables`
// is referencingTables(), read before that transaction opened. Returns
// { removed, kept }: the ids deleted, and the ids kept because something holds them.
async function deleteUnreferenced(ids, tables) {
  const unique = [...new Set(ids)];
  const owned = unique.length ? await referencedIds(unique, tables) : new Set();
  const doomed = unique.filter(id => !owned.has(id));
  for (let i = 0; i < doomed.length; i += CHUNK) {
    const chunk = doomed.slice(i, i + CHUNK);
    const marks = chunk.map(() => '?').join(',');
    for (const table of DESCRIBING_ROWS) {
      await db.run(`DELETE FROM ${table} WHERE card_id IN (${marks})`, chunk);
    }
    await db.run(`DELETE FROM card_cache WHERE id IN (${marks})`, chunk);
  }
  return { removed: doomed, kept: unique.filter(id => owned.has(id)) };
}

module.exports = {
  DESCRIBING_ROWS, CARD_ID_COLUMNS, CARD_JSON_COLUMNS, NOT_REFERENCES,
  referenceColumns, jsonValues, referencingTables, referencedIds, deleteUnreferenced,
};
