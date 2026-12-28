// Two things that put cards where their owner did not ask for them:
// - another member's list of what is in a product decides what opening yours adds only
//   as you were shown it when you saved the purchase;
// - sorting a binder with more cards than it takes leaves the rest in Unsorted, where
//   they can be seen, and its Undo brings them back.
const assert = require('assert');
const harness = require('./harness');

const tmp = harness.tempDatabase('recipesresort');
const db = require('../../src/db');

async function main() {
  await harness.prepare(db);
  for (const name of ['a', 'b', 'c', 'd']) {
    await db.run(`INSERT INTO card_cache (id, name, game, language, set_id, set_name, number, last_updated)
                  VALUES (?, ?, 'mtg', 'English', 'tst', 'Test', ?, datetime('now'))`, [`mtg-${name}`, name, name]);
  }
  const alice = await harness.member(db, 'alice');
  const bob = await harness.member(db, 'bob');
  const comp = {};
  const binder = async (capacity) => {
    const id = (await db.run(`INSERT INTO locations (name, type, user_id, sort_order) VALUES ('B', 'Binder', ?, '[{"by":"name","dir":"asc"}]')`, [alice.id])).lastID;
    comp[id] = (await db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, ?)`, [id, capacity])).lastID;
    return id;
  };
  const small = await binder(2);
  const copies = [];
  for (const [slot, name] of [[1, 'd'], [2, 'c'], [3, 'b'], [4, 'a']]) {
    copies.push((await db.run(`INSERT INTO collection (card_id, user_id, quantity, game, location_id, compartment_id, position) VALUES (?, ?, 1, 'mtg', ?, ?, ?)`,
      [`mtg-${name}`, alice.id, small, comp[small], slot * 1000])).lastID);
  }

  const srv = await harness.startServer(tmp);
  const ok = async (method, url, body, as = alice) => {
    const res = await srv.request(method, url, { as, body });
    assert.ok(res.status >= 200 && res.status < 300, `${method} ${url}: ${res.status} ${res.error || res.text}`);
    return res.json;
  };
  try {
    const recipe = (card) => ok('POST', '/api/sealed/templates', { product_name: 'Gift Box', game: 'mtg', components: [{ component_type: 'card', card_id: card, quantity: 1 }] }, bob);
    const buy = async (extra = {}) => {
      const { purchase } = await ok('POST', '/api/sealed/purchases', { product_name: 'Gift Box', game: 'mtg', ...extra });
      return { ...purchase, unit: (await ok('GET', `/api/sealed/purchases/${purchase.id}`)).units[0].id };
    };
    const open = async (unit) => ((await ok('PUT', `/api/sealed/units/${unit}/open`, { opened: true })).applied || []).map(c => c.card_id);
    const shown = async () => (await ok('GET', '/api/sealed/templates/match?product_name=Gift%20Box&game=mtg')).template.version;

    await recipe('mtg-a');
    const unseen = await buy();
    const version = await shown();
    const seen = await buy({ recipe_seen: version });
    await recipe('mtg-b');
    const late = await buy({ recipe_seen: version });
    assert.deepStrictEqual(await open(unseen.unit), [], 'a list nobody showed the buyer adds nothing');
    assert.deepStrictEqual(await open(seen.unit), ['mtg-a'], 'the one they saw is what they get, whatever it says now');
    assert.deepStrictEqual(await open(late.unit), [], 'a version that is gone was not the one saved');
    assert.deepStrictEqual(await open((await buy({ recipe_seen: await shown() })).unit), ['mtg-b']);
    const { purchase: his } = await ok('POST', '/api/sealed/purchases', { product_name: 'Gift Box', game: 'mtg' }, bob);
    const hisUnit = (await ok('GET', `/api/sealed/purchases/${his.id}`, undefined, bob)).units[0].id;
    assert.strictEqual((await ok('PUT', `/api/sealed/units/${hisUnit}/open`, { opened: true }, bob)).applied.length, 1, 'your own needs no asking');
    console.log('PASS: recipesresort - another member\'s list applies only as it was seen');

    const where = async () => (await db.all(`SELECT id, location_id, compartment_id, position FROM collection WHERE id IN (${copies.join(',')}) ORDER BY id`));
    const before = await where();
    const placed = await ok('POST', `/api/locations/${small}/resort`);
    const after = await where();
    assert.strictEqual(after.filter(c => c.location_id === small && c.compartment_id).length, 2);
    assert.deepStrictEqual(after.filter(c => !c.compartment_id).map(c => c.location_id), [null, null], 'what does not fit is in Unsorted');
    const undo = placed.map(({ entry, was, recommended }) => ({ id: entry.entry_id, was, now: { compartment_id: recommended?.compartment_id ?? null, position: recommended?.position ?? 0 } }));
    assert.strictEqual((await ok('POST', `/api/locations/${small}/resort/undo`, { copies: undo })).restored, 4);
    assert.deepStrictEqual(await where(), before);
    // Put away somewhere else since: nothing is moved back.
    const again = await ok('POST', `/api/locations/${small}/resort`);
    const out = again.find(c => !c.recommended).entry.entry_id;
    const other = await ok('POST', '/api/locations', { name: 'Other', type: 'Box', compartments: 1 });
    await ok('PUT', `/api/collection/${out}`, { location_id: other.id ?? other.location?.id });
    const refused = await srv.request('POST', `/api/locations/${small}/resort/undo`, { as: alice, body: { copies: again.map(({ entry, was, recommended }) => ({ id: entry.entry_id, was, now: { compartment_id: recommended?.compartment_id ?? null, position: recommended?.position ?? 0 } })) } });
    assert.strictEqual(refused.status, 409, refused.text);
    console.log('PASS: recipesresort - cards a sort has no room for go to Unsorted, and Undo brings them back');
  } finally {
    await srv.stop();
  }
}

main()
  .then(() => harness.cleanup(db, tmp), async (err) => { console.error(`FAIL: recipesresort - ${err.stack}`); process.exitCode = 1; await harness.cleanup(db, tmp); });
