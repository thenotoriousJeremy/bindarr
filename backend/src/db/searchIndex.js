// The tables behind the search box (backend/src/finder/): the cards a source lists
// that this install has not looked at yet, and when each list was last fetched.
//
// They are not card_cache rows on purpose. A row there is a card someone opened,
// owns or browsed, and price updates, set pages and backups work through all of
// them; a game's whole list in it would hand each of those tens of thousands of
// cards nobody has. Nothing here is the user's: a backup may leave these tables out,
// and dropping them only means the lists are fetched again.
//
// No column here is called card_id: utils/cardReferences.js takes any table with
// one as holding on to a card.
const { run } = require('./connection');

const TABLES = [
  // ref is the id the card has, or would have, in card_cache; for a source that
  // lists names only (Scryfall) it is the name, and set, number and picture are
  // NULL. looked_at: when every printing of that name was last fetched.
  `CREATE TABLE IF NOT EXISTS card_name_list (
     game TEXT NOT NULL,
     language TEXT NOT NULL,
     ref TEXT NOT NULL,
     name TEXT NOT NULL,
     printed_name TEXT,
     set_id TEXT,
     number TEXT,
     image_url TEXT,
     looked_at DATETIME,
     PRIMARY KEY(game, language, ref)
   ) WITHOUT ROWID`,
  // One row per list. fetched_at is the last complete fetch, tried_at the last
  // attempt, so a source that is down is not asked again at every keystroke.
  `CREATE TABLE IF NOT EXISTS card_name_lists (
     game TEXT NOT NULL,
     language TEXT NOT NULL,
     source TEXT NOT NULL,
     cards INTEGER NOT NULL DEFAULT 0,
     fetched_at DATETIME,
     tried_at DATETIME,
     PRIMARY KEY(game, language)
   )`,
  // The size printed after a card's number, for sets the sets table does not have:
  // those of other languages (finder/setSizes.js). set_id is in lower case.
  `CREATE TABLE IF NOT EXISTS card_name_set_sizes (
     game TEXT NOT NULL,
     language TEXT NOT NULL,
     set_id TEXT NOT NULL,
     printed INTEGER NOT NULL,
     fetched_at DATETIME DEFAULT CURRENT_TIMESTAMP,
     PRIMARY KEY(game, language, set_id)
   ) WITHOUT ROWID`,
];

async function createSearchTables() {
  for (const sql of TABLES) await run(sql);
}

module.exports = { createSearchTables };
