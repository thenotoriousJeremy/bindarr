// Undo after moving copies with the edit form: every copy goes back, though the
// containers were renumbered around them.
//
// The move recorded each copy's slot as it was before renumbering, and an undo
// only moves a copy still in the recorded slot, so a moved stack came back in part.
const assert = require('assert');
const harness = require('./harness');

const tmp = harness.tempDatabase('moves');
const db = require('../../src/db');

async function main() {
  await harness.prepare(db);
  const alice = await harness.member(db, 'alice');
  for (const name of ['a', 'b', 'c', 'd', 'e', 'f']) {
    await db.run(`INSERT INTO card_cache (id, name, game, language, set_id, set_name, number, last_updated)
                  VALUES (?, ?, 'mtg', 'English', 'tst', 'Test', ?, datetime('now'))`, [`mtg-${name}`, name, name]);
  }
  const place = async (name, type, sort) => {
    const id = (await db.run(`INSERT INTO locations (name, type, user_id, sort_order) VALUES (?, ?, ?, ?)`, [name, type, alice.id, sort])).lastID;
    const comp = (await db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, 18)`, [id])).lastID;
    return { id, comp };
  };
  const byName = '[{"by":"name","dir":"asc"}]';
  const copy = async (card, at, slot) => (await db.run(
    `INSERT INTO collection (card_id, user_id, quantity, condition, printing, language, game, location_id, compartment_id, position)
     VALUES (?, ?, 1, 'Near Mint', 'Normal', 'English', 'mtg', ?, ?, ?)`,
    [`mtg-${card}`, alice.id, at.id, at.comp, slot * 1000])).lastID;

  // For each kind of container: A holds e c a b (added in that order), B holds d f; all of A moves to B,
  // so B's d and f make the moved cards shift once they are renumbered.
  const cases = [];
  for (const [type, sort] of [['Binder', byName], ['Box', byName], ['Box', 'custom']]) {
    const from = await place(`${type} ${sort} from`, type, sort);
    const to = await place(`${type} ${sort} to`, type, byName);
    const moving = [];
    // Added out of order, each in its slot by name.
    for (const [card, slot] of [['e', 4], ['c', 3], ['a', 1], ['b', 2]]) moving.push(await copy(card, from, slot));
    await copy('d', to, 1);
    await copy('f', to, 2);
    // The custom box moves only some, so its own order has to survive too.
    cases.push({ type, sort, from, to, ids: sort === 'custom' ? [moving[1], moving[3]] : moving, one: moving[1] });
  }

  const srv = await harness.startServer(tmp);
  try {
    const post = async (url, body) => {
      const res = await srv.request('POST', url, { as: alice, body });
      assert.strictEqual(res.status, 200, res.text);
      return res.json;
    };
    const inOrder = async (at) => (await db.all(`SELECT id FROM collection WHERE compartment_id = ? ORDER BY position`, [at.comp])).map(r => r.id);
    for (const c of cases) {
      const before = await inOrder(c.from);
      const moved = await post('/api/collection/edit', { entry_ids: c.ids, changes: { location_id: c.to.id } });
      assert.strictEqual(moved.affected, c.ids.length, `${c.type} ${c.sort}: moved`);
      const undone = await post(`/api/collection/history/${moved.batch_id}/undo`);
      assert.deepStrictEqual([undone.restored, undone.kept], [c.ids.length, 0], `${c.type} ${c.sort}: every copy comes back`);
      assert.deepStrictEqual(await inOrder(c.from), before, `${c.type} ${c.sort}: in the order they had`);
    }

    // The same through the single edit, into the middle of a sorted page.
    const { from, to, one } = cases[0];
    const before = await inOrder(from);
    const res = await srv.request('PUT', `/api/collection/${one}`, { as: alice, body: { location_id: to.id } });
    assert.strictEqual(res.status, 200, res.text);
    const undone = await post(`/api/collection/history/${res.json.history_batch}/undo`);
    assert.deepStrictEqual([undone.restored, undone.kept], [1, 0], 'single edit undone');
    assert.deepStrictEqual(await inOrder(from), before);
    console.log('PASS: moves - undo after a move puts every copy back');

    // Every way of filing is in the card's history.
    const last = () => db.get(`SELECT id, event, changes FROM collection_events WHERE entry_id = ? ORDER BY id DESC`, [one]);
    let seen = (await last()).id;
    const moved = async (what, locationId) => {
      const event = await last();
      assert.ok(event.id > seen && event.event === 'moved', `${what} is recorded`);
      assert.strictEqual(JSON.parse(event.changes).location_id[1], locationId, what);
      seen = event.id;
    };
    const unfile = () => post('/api/collection/bulk', { entry_ids: [one], action: 'move', value: null });
    await unfile();
    seen = (await last()).id;
    await post(`/api/locations/${to.id}/apply-all`, { entry_ids: [one] });
    await moved('apply-all', to.id);
    const { previous } = await unfile();
    seen = (await last()).id;
    await post('/api/collection/restore-placement', { placements: previous });
    await moved('restore-placement', to.id);
    // One binder holds most of the set, which makes it the obvious place.
    await post('/api/collection', { card_id: 'mtg-d', game: 'mtg', location_id: to.id, quantity: 8 });
    await unfile();
    seen = (await last()).id;
    await post('/api/locations/put-away/all', { entry_ids: [one] });
    await moved('put-away', to.id);
    seen = (await last()).id;
    const hand = cases[2];
    await post(`/api/collection/${one}/place`, { compartment_id: hand.from.comp, slot: 9 });
    await moved('place', hand.from.id);
    await post(`/api/locations/${from.id}/resort`);
    assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM collection_events WHERE event = 'moved' AND entry_id IN (SELECT id FROM collection WHERE location_id = ?) AND id > ?`, [from.id, seen])).n, 0,
      'a re-sort that only changes pockets is not');
    console.log('PASS: moves - filing is recorded');
  } finally {
    await srv.stop();
  }
}

main()
  .then(() => harness.cleanup(db, tmp), async (err) => { console.error(`FAIL: moves - ${err.stack}`); process.exitCode = 1; await harness.cleanup(db, tmp); });
