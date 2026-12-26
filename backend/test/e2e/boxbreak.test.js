// Opening a box, over the API a scanning session uses: buy a sealed box, open it,
// add cards and record them as out of it. Its price is shared over them by value,
// again with every card, leaving a price paid that was typed by hand, and counting
// what was sold out of it.
//
// Runs offline (harness.js): every card is seeded into card_cache.
const assert = require('assert');
const harness = require('./harness');

const tmp = harness.tempDatabase('boxbreak');
const db = require('../../src/db');

let srv;

async function main() {
  await harness.prepare(db);
  for (const [id, price] of [['box-dear', 6], ['box-cheap', 2], ['box-unpriced', 0], ['box-late', 2], ['box-last', 8]]) {
    await db.run(
      `INSERT INTO card_cache (id, name, game, set_id, set_name, number, price_trend, language, last_updated)
       VALUES (?, ?, 'pokemon', 'base1', 'Base Set', '1', ?, 'English', datetime('now'))`,
      [id, id, price]
    );
  }
  const alice = await harness.member(db, 'alice');
  const bob = await harness.member(db, 'bob');
  srv = await harness.startServer(tmp);

  const ok = async (method, url, body, as = alice) => {
    const res = await srv.request(method, url, { as, body });
    // Status 0 is a request that got no answer (harness.js).
    assert.ok(res.status >= 200 && res.status < 300, `${method} ${url}: ${res.status} ${res.error || res.text}`);
    return res.json;
  };

  const { purchase } = await ok('POST', '/api/sealed/purchases', { product_name: 'Test box', game: 'pokemon', unit_price: 100 });
  const unit = (await ok('GET', `/api/sealed/purchases/${purchase.id}`)).units[0].id;
  await ok('PUT', `/api/sealed/units/${unit}/open`, { opened: true });

  const add = async (card_id, extra = {}) => (await ok('POST', '/api/collection', { card_id, game: 'pokemon', ...extra })).id;
  const out = (ids) => ok('POST', '/api/collection/bulk', { entry_ids: ids, action: 'set_sealed_unit', value: unit });
  const paid = async (ids) => {
    const rows = await db.all(`SELECT id, purchase_price FROM collection WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
    return ids.map(id => rows.find(row => row.id === id)?.purchase_price);
  };

  const dear = await add('box-dear');
  await out([dear]);
  assert.deepStrictEqual(await paid([dear]), [100], 'the first card carries the box until there are more');
  const cheap = await add('box-cheap');
  const unpriced = await add('box-unpriced');
  await out([cheap, unpriced]);
  // The unpriced card counts as the median of 6 and 2.
  assert.deepStrictEqual(await paid([dear, cheap, unpriced]), [50, 16.67, 33.33]);
  console.log('PASS: the box price is shared by value, and again with each card');

  // A price typed by hand, in the card or with the add, stays.
  await ok('PUT', `/api/collection/${cheap}`, { purchase_price: 10 });
  const late = await add('box-late', { purchase_price: 30 });
  const { history_batch: batch } = await out([late]);
  assert.deepStrictEqual(await paid([dear, cheap, unpriced, late]), [30, 10, 30, 30]);
  console.log('PASS: a price paid typed by hand is left alone');

  // The same link again changes nothing, and Undo puts the earlier shares back.
  await out([late]);
  assert.deepStrictEqual(await paid([dear, cheap, unpriced, late]), [30, 10, 30, 30], 'running it again is safe');
  await ok('POST', `/api/collection/history/${batch}/undo`);
  assert.deepStrictEqual(await paid([dear, cheap, unpriced, late]), [50, 10, 33.33, 30]);
  await out([late]);
  assert.deepStrictEqual(await paid([dear, cheap, unpriced, late]), [30, 10, 30, 30], 'the typed prices are still typed after an Undo');
  console.log('PASS: re-running and Undo are safe');

  // A sold card keeps its share: the others do not take it on again.
  await ok('POST', '/api/transfers/external', { transaction_type: 'sale', given_items: [{ type: 'card', id: dear, sale_price: 40 }] });
  const last = await add('box-last');
  await out([last]);
  const shares = await paid([cheap, unpriced, late, last]);
  assert.strictEqual(Math.round((30 + shares.reduce((sum, n) => sum + n, 0)) * 100), 10000, `the box stays at 100: ${shares}`);
  assert.deepStrictEqual(shares, [10, 15, 30, 15]);
  console.log('PASS: selling a card does not move its cost onto the others');

  // Asking for the split with its own button replaces typed prices too, and an
  // even split holds for the cards added after it.
  await ok('POST', '/api/collection/bulk', { entry_ids: [cheap], action: 'link_sealed_unit', value: { unit_id: unit, total: 100, method: 'equal' } });
  assert.deepStrictEqual(await paid([cheap, unpriced, late, last]), [17.5, 17.5, 17.5, 17.5], 'they share what the sold one left');
  const extra = await add('box-dear');
  await out([extra]);
  assert.deepStrictEqual(await paid([cheap, unpriced, late, last, extra]), [14, 14, 14, 14, 14]);
  console.log('PASS: the split asked for by button, and its method, hold');

  // Someone else's box takes none of your cards.
  const theirs = await srv.request('POST', '/api/collection/bulk', { as: bob, body: { entry_ids: [extra], action: 'set_sealed_unit', value: unit } });
  assert.strictEqual(theirs.status, 400, theirs.text);
  console.log('PASS: another member cannot use the box');
}

main()
  .catch((err) => { console.error(err); if (srv) console.error(srv.tail()); process.exitCode = 1; })
  .finally(async () => {
    if (srv) await srv.stop();
    await new Promise(resolve => db.dbConnection.close(resolve));
    require('fs').rmSync(tmp.dir, { recursive: true, force: true });
  });
