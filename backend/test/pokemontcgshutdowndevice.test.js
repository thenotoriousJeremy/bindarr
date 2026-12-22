// pokemontcg.io closing on a phone (src/embedded): the launch after the date
// switches an install still set to it, and the owner's notice is answered there,
// where the admin routes that renumber are not. Nothing reaches the network.
const assert = require('assert');
const { loadEmbedded, sleep } = require('./deviceHarness');

const { embedded, db, cleanup } = loadEmbedded('devicesunset');
const pokemonProvider = require('../src/utils/pokemonProvider');
const tcgdex = require('../src/tcgdexApi');
let walks = 0;
// Forced walks only: a launch also asks for the unforced fill of an empty table.
tcgdex.fetchAndCacheSets = async (force) => { if (force) walks++; };
tcgdex.listSets = async () => [];
require('../src/tcgplayerCatalog').start = () => {};

async function main() {
  await embedded.start();
  await embedded.stop();   // the first launch's own jobs are done
  await db.run(`UPDATE app_settings SET pokemon_provider = 'pokemontcg' WHERE id = 1`);
  await db.run(`INSERT INTO card_cache (id, name, set_id, number, game, language) VALUES ('sv1-1', 'Sprigatito', 'sv1', '1', 'pokemon', 'English')`);
  const owner = (await db.get(`SELECT id FROM users WHERE role = 'admin'`)).id;
  await db.run(`INSERT INTO collection (user_id, card_id, quantity) VALUES (?, 'sv1-1', 1)`, [owner]);
  for (const [id, game] of [['tst1', 'pokemon'], ['mtg-tst', 'mtg'], ['lor-tst', 'lorcana']]) {
    await db.run(`INSERT OR IGNORE INTO sets (id, name, game) VALUES (?, ?, ?)`, [id, id, game]);
  }
  await db.run(`INSERT OR REPLACE INTO device_state (key, value) VALUES ('sets_refreshed_at', ?), ('sets_checked_at', ?)`,
    [String(Date.now()), String(Date.now())]);

  walks = 0;
  pokemonProvider.clock.now = () => Date.parse('2027-04-01T00:00:00Z');
  await embedded.start();
  for (let i = 0; i < 200 && !walks; i++) await sleep(20);
  assert.strictEqual((await db.get(`SELECT pokemon_provider AS p FROM app_settings WHERE id = 1`)).p, 'tcgdex');
  assert.strictEqual(walks, 1, 'the set list followed, as a background job');
  assert.strictEqual((await require('../src/pokemonMigration').legacyCards(owner)).ids.size, 1);
}

main().then(() => {
  console.log('pokemontcgshutdowndevice.test.js: all assertions passed');
}).catch((err) => {
  console.error(err);
  process.exitCode = 1;
}).finally(cleanup);
