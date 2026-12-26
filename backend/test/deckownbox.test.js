// Two decks, each kept in a Deck Box of its own, share some cards (two precons of
// one set, #259). Each deck's plan takes the copies in its own box, whichever deck
// was made last, and another deck's box is opened only when the card is nowhere else.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-deck-own-box-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.DEFAULT_ADMIN_PASSWORD = 'test-admin-password';

const db = require('../src/db');
const { deckSummaries } = require('../src/utils/deckSummary');
const { deckAvailability, locationsFor, checkoutDeck, returnDeck } = require('../src/utils/deckAllocation');

const SHARED = ['Sol Ring', 'Command Tower'];
let clock = 0;

const own = (cardId, location, quantity = 1) => db.run(
  `INSERT INTO collection (card_id, quantity, game, user_id, location_id, added_at)
   VALUES (?, ?, 'mtg', 1, ?, DATETIME('2026-01-01', ?))`,
  [cardId, quantity, location, `+${++clock} minutes`]);
const box = async (name) => (await db.run(
  `INSERT INTO locations (name, type, user_id) VALUES (?, 'Deck Box', 1)`, [name])).lastID;
async function deck(name, cards, { any = 0 } = {}) {
  const made = await db.run(
    `INSERT INTO decks (name, game, format, user_id, target_size, any_printing) VALUES (?, 'mtg', 'Casual', 1, ?, ?)`,
    [name, cards.length, any]);
  for (const id of cards) {
    await db.run(`INSERT INTO deck_cards (deck_id, card_id, quantity) VALUES (?, ?, 1)`, [made.lastID, id]);
  }
  return db.get(`SELECT * FROM decks WHERE id = ?`, [made.lastID]);
}
// A deck with a box of its own, holding one copy of each of its cards.
async function precon(name, cards, options) {
  const location = await box(name);
  for (const id of cards) await own(id, location);
  return { location, deck: await deck(name, cards, options) };
}
const decksNow = () => db.all(`SELECT * FROM decks WHERE user_id = 1`);
const placeOf = async (id) => (await deckSummaries(await decksNow(), 1)).find(d => d.id === id).place;
// Which containers a deck's pull list sends you to.
const pulls = async (d) => locationsFor(await deckAvailability(await db.get(`SELECT * FROM decks WHERE id = ?`, [d.id]), 1))
  .flatMap(c => c.locations.map(l => l.location_id));

async function onlyFrom({ deck: d, location }, label) {
  const from = await pulls(d);
  assert.strictEqual(from.length, 3, `${label}: every card found`);
  assert.deepStrictEqual([...new Set(from)], [location], `${label}: all from its own box`);
  assert.strictEqual((await placeOf(d.id))?.location_id, location, `${label}: and listed as kept there`);
}

async function wipe() {
  for (const table of ['deck_allocations', 'deck_cards', 'decks', 'collection', 'compartments', 'locations']) {
    await db.run(`DELETE FROM ${table}`);
  }
}

async function run() {
  await db.initDb();
  for (const [id, name] of [...SHARED.map(n => [n, n]), ['World', 'World'], ['Counter', 'Counter'],
    ['Sol Ring other', 'Sol Ring']]) {
    await db.run(`INSERT INTO card_cache (id, name, game, oracle_id) VALUES (?, ?, 'mtg', ?)`, [id, name, name]);
  }

  const world = ['World Shaper', [...SHARED, 'World']];
  const counter = ['Counter Intelligence', [...SHARED, 'Counter']];
  for (const order of [[world, counter], [counter, world]]) {
    await wipe();
    const made = [];
    for (const [name, cards] of order) made.push(await precon(name, cards));
    for (const d of made) await onlyFrom(d, `${d.deck.name}, ${order[0][0]} made first`);

    // Taken out, each holds its own box's copies, one after the other.
    for (const d of made) await checkoutDeck(d.deck.id, 1);
    for (const d of made) await onlyFrom(d, `${d.deck.name} taken out`);
    for (const d of made) await returnDeck(d.deck.id, 1);
  }
  console.log('PASS: each deck takes the shared cards from its own box, in either order');

  // Another deck's box comes after every other copy, loose ones too, and is used
  // when there is no other.
  await wipe();
  const theirs = await precon(...counter);
  const binder = (await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Binder', 'Binder', 1)`)).lastID;
  await own('Sol Ring', null);
  await own('Command Tower', binder);
  await own('Sol Ring', theirs.location);
  const boxless = await deck('Boxless', SHARED);
  assert.deepStrictEqual((await pulls(boxless)).sort(), [null, binder].sort(), 'loose and binder copies before a deck’s box');
  await db.run(`DELETE FROM collection WHERE location_id IS NULL`);
  assert.deepStrictEqual((await pulls(boxless)).sort(), [theirs.location, binder].sort(), 'its box when there is nothing else');
  console.log('PASS: another deck’s box is the last place looked');

  // Accepting other printings: one in the deck's own box, or loose, comes before
  // the listed printing in another deck's box.
  await wipe();
  const other = await precon('Counter Intelligence', ['Sol Ring']);
  const mine = await box('World Shaper');
  await own('Sol Ring other', mine);
  const anyDeck = await deck('World Shaper', ['Sol Ring'], { any: 1 });
  assert.deepStrictEqual(await pulls(anyDeck), [mine]);
  await db.run(`UPDATE collection SET location_id = NULL WHERE location_id = ?`, [mine]);
  assert.deepStrictEqual(await pulls(anyDeck), [null]);
  assert.ok(other);
  console.log('PASS: a substitute comes before another deck’s own copy');

  // A copy of a deck has its name, not its box: two imports of one precon each
  // keep theirs, and the third deck of that name takes loose copies first.
  await wipe();
  const first = await precon(...world);
  const second = await precon(...world);
  await onlyFrom(first, 'the first import');
  await onlyFrom(second, 'the second import');
  for (const id of world[1]) await own(id, null);
  const copy = await deck(...world);
  assert.deepStrictEqual(await pulls(copy), [null, null, null]);
  console.log('PASS: decks of one name each get one box');

  // A box names the deck with the longest name it holds.
  await wipe();
  const short = await precon('Goblins', ['Sol Ring']);
  const long = await precon('Goblins 2', ['Sol Ring']);
  assert.deepStrictEqual(await pulls(short.deck), [short.location]);
  assert.deepStrictEqual(await pulls(long.deck), [long.location]);
  console.log('PASS: a longer deck name keeps its box');
}

run()
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(async () => {
    await new Promise(resolve => db.dbConnection.close(() => resolve()));
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(tmpDb + suffix); } catch { /* gone */ }
    }
  });
