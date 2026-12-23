// The search box over HTTP (routes/find.js): behind the sign-in gate, scoped to the
// person asking, strict about what it takes, and answering while every card source is
// out of reach. What a line finds is test/finder.test.js's subject.
const assert = require('assert');
const harness = require('./harness');

const tmp = harness.tempDatabase('find');
const db = require('../../src/db');

async function check(name, fn) {
  try { await fn(); console.log(`PASS: ${name}`); } catch (err) { console.error(`FAIL: ${name} -`, err.message); throw err; }
}

const card = (id, name, set_id, set_name, number) => db.run(
  `INSERT INTO card_cache (id, name, supertype, types, rarity, set_id, set_name, number, price_trend, price_currency, game, language)
   VALUES (?, ?, 'Pokémon', '["Fire"]', 'Rare', ?, ?, ?, 12, 'USD', 'pokemon', 'English')`, [id, name, set_id, set_name, number]
);
const own = (user, cardId, quantity, location = null) => db.run(
  `INSERT INTO collection (card_id, user_id, quantity, condition, printing, language, game, list_type, location_id)
   VALUES (?, ?, ?, 'Near Mint', 'Holofoil', 'English', 'pokemon', 'collection', ?)`, [cardId, user.id, quantity, location]
);

(async () => {
  await harness.prepare(db);
  const alice = await harness.member(db, 'alice');
  const bob = await harness.member(db, 'bob');
  await card('tcgdex-en-base1-4', 'Charizard', 'base1', 'Base Set', '4');
  await card('tcgdex-en-sv03.5-006', 'Charizard ex', 'sv03.5', '151', '006');
  const box = (await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Secret vault', 'Box', ?)`, [bob.id])).lastID;
  await own(alice, 'tcgdex-en-base1-4', 2);
  await own(bob, 'tcgdex-en-sv03.5-006', 7, box);
  await db.run(`INSERT INTO decks (user_id, name, game) VALUES (?, 'Charizard secret', 'pokemon')`, [bob.id]);

  const srv = await harness.startServer(tmp);
  let failed = 0;
  try {
    const find = (query, as = alice) => srv.request('GET', `/api/find?${new URLSearchParams(query)}`, { as });

    await check('needs a sign-in, on every path', async () => {
      for (const path of ['', '/every', '/printings', '/all', '/elsewhere']) {
        assert.strictEqual((await srv.request('GET', `/api/find${path}?game=pokemon&q=charizard`)).status, 401, path);
      }
    });

    await check('answers with your copies and no one else’s', async () => {
      const a = (await find({ game: 'pokemon', q: 'charizard' })).json;
      assert.deepStrictEqual([a.have.copies, a.have.rows.map(r => r.card.name), a.decks, a.places], [2, ['Charizard'], [], []]);
      const b = (await find({ game: 'pokemon', q: 'charizard' }, bob)).json;
      assert.deepStrictEqual([b.have.copies, b.have.rows[0].place.name, b.decks.length], [7, 'Secret vault', 1]);
      assert.strictEqual((await find({ game: 'pokemon', q: 'in secret' })).json.have.copies, 0);
      const page = (await srv.request('GET', '/api/find/all?game=pokemon&q=charizard&scope=mine', { as: alice })).json;
      assert.deepStrictEqual([page.total, page.totals.copies], [1, 2]);
      const every = async (as) => (await srv.request('GET', '/api/find/every?games=pokemon,mtg,chess&q=charizard', { as })).json.answers;
      assert.deepStrictEqual((await every(alice)).map(x => [x.game, x.have.copies, x.places.length]), [['pokemon', 2, 0], ['mtg', 0, 0]]);
      assert.deepStrictEqual((await every(bob)).map(x => x.have.copies), [7, 0]);
      const recent = (await find({ game: 'pokemon', q: '', recent: 'tcgdex-en-sv03.5-006' })).json.recent[0];
      assert.deepStrictEqual([recent.have, recent.copy], [0, null]);
    });

    await check('answers while no source can be reached', async () => {
      const r = await find({ game: 'pokemon', q: 'charizard', deep: '1' });
      assert.strictEqual(r.status, 200);
      assert.ok(['loading', 'failed'].includes(r.json.list.state), r.json.list.state);
      assert.strictEqual(r.json.cards.total + r.json.have.rows.length, 3, 'both cards, one of them also under what you have');
      for (const game of ['mtg', 'lorcana', 'riftbound', 'yugioh', 'gundam']) {
        assert.strictEqual((await find({ game, q: 'dragon', deep: '1' })).status, 200, game);
      }
    });

    await check('refuses what is not a question, and survives anything typed', async () => {
      assert.strictEqual((await find({ game: 'chess', q: 'x' })).status, 400);
      assert.strictEqual((await find({ q: 'x' })).status, 400);
      assert.strictEqual((await srv.request('GET', '/api/find/every?games=chess&q=x', { as: alice })).status, 400);
      const odd = ["'; DROP TABLE collection; --", '%', '_', '"', '((((', 'price>', 'set:', '-', '!', ':', '\u0000', '🂡🂡', 'a'.repeat(5000), '*'.repeat(200), 'name:/(a+)+$/ aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!', '٣', 'in in in in', 'or or or', 'c:r or (t:goblin'];
      for (const q of odd) {
        for (const path of ['', '/every', '/all', '/elsewhere']) {
          const r = await srv.request('GET', `/api/find${path}?${new URLSearchParams({ game: 'pokemon', games: 'mtg', q })}`, { as: alice });
          assert.strictEqual(r.status, 200, `${path} ${q.slice(0, 40)}: ${r.status} ${r.error || r.text.slice(0, 200)}`);
        }
      }
      const twice = await srv.request('GET', '/api/find?game=pokemon&q=a&q=b&limit=-5&have=x&lang[]=1&currency=EVIL', { as: alice });
      assert.strictEqual(twice.status, 200);
      assert.ok(await srv.alive());
    });
  } catch (error) {
    failed = 1;
    console.error(error);
    console.error(srv.tail());
  } finally {
    await srv.stop();
    await harness.cleanup(db, tmp);
  }
  process.exit(failed);
})();
