// A backup that left out the unused cached cards restores to a working app: put
// back the documented way (the file copied over the database while the server is
// stopped), with the collection, decks, lists, trash, prices and history intact.
//
// Run: `node test/e2e/backuprestore.test.js`
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3');
const harness = require('./harness');

const tmp = harness.tempDatabase('backuprestore');
const db = require('../../src/db');

const HELD = 'mtg-held-1';
const WANTED = 'mtg-wanted-1';
const DECKED = 'mtg-decked-1';
const TRASHED = 'mtg-trashed-1';

let srv;

async function main() {
  await harness.prepare(db);
  const alice = await harness.member(db, 'alice');
  const admin = await harness.admin(db);
  const card = (id, price) => db.run(
    `INSERT INTO card_cache (id, name, game, set_id, set_name, number, price_trend, last_updated) VALUES (?, ?, 'mtg', 'mtg-abc', 'ABC', '1', ?, CURRENT_TIMESTAMP)`,
    [id, id, price]
  );
  for (const id of [HELD, WANTED, DECKED, TRASHED]) {
    await card(id, 3);
    await db.run(`INSERT INTO price_history (card_id, price, currency, recorded_at) VALUES (?, 2, 'USD', '2026-01-01 00:00:00'), (?, 3, 'USD', '2026-02-01 00:00:00')`, [id, id]);
  }
  await db.withTransaction(async () => {
    for (let i = 0; i < 3000; i++) {
      await card(`mtg-unused-${i}`, 1);
      await db.run(`INSERT INTO price_history (card_id, price) VALUES (?, 1)`, [`mtg-unused-${i}`]);
    }
  });

  srv = await harness.startServer(tmp);
  const api = async (method, url, body, as = alice) => {
    const res = await srv.request(method, url, { as, body });
    assert.ok(res.status < 300, `${method} ${url} -> ${res.status} ${JSON.stringify(res.json)}`);
    return res.json;
  };


  await api('POST', '/api/collection', { card_id: HELD, quantity: 2 });
  await api('POST', '/api/collection', { card_id: TRASHED });
  await api('POST', '/api/collection', { card_id: DECKED, quantity: 2 });
  const deck = await api('POST', '/api/decks', { name: 'Deck', game: 'mtg' });
  await api('POST', `/api/decks/${deck.id}/cards`, { card_id: DECKED, quantity: 2 });
  const list = await api('POST', '/api/lists', { name: 'Wanted', kind: 'custom' });
  await api('POST', `/api/lists/${list.id}/items`, { card_id: WANTED });
  const listed = await api('GET', '/api/collection');
  const trashedRow = listed.find(c => c.card_id === TRASHED);
  await api('DELETE', `/api/collection/${trashedRow.entry_id}`);

  const views = async () => ({
    collection: await api('GET', '/api/collection'),
    deck: await api('GET', `/api/decks/${deck.id}`),
    list: await api('GET', `/api/lists/${list.id}`),
    prices: await Promise.all([HELD, WANTED, DECKED, TRASHED].map(id => api('GET', `/api/cards/${id}/price-history?range=all`))),
    trash: await api('GET', '/api/collection/trash'),
  });
  // Recorded points are what must survive; "now" points move with the clock.
  const stable = (v) => JSON.stringify(v, (key, value) => (key === 'time' || key === 'last_updated' ? undefined : value));
  const before = await views();

  const made = await api('POST', '/api/admin/backups', undefined, admin);
  await srv.stop();

  const file = path.join(tmp.dir, 'backups', made.file);
  const restored = { dir: path.join(tmp.dir, 'restored'), file: path.join(tmp.dir, 'restored', 'bindarr.db') };
  fs.mkdirSync(restored.dir);
  fs.copyFileSync(file, restored.file);
  const cached = await new Promise((resolve, reject) => {
    const conn = new sqlite3.Database(file, sqlite3.OPEN_READONLY);
    conn.all(`SELECT id FROM card_cache`, (err, rows) => conn.close(() => (err ? reject(err) : resolve(rows.map(r => r.id).sort()))));
  });
  assert.deepStrictEqual(cached, [DECKED, HELD, TRASHED, WANTED].sort(), 'the unused cards are not in the backup');

  srv = await harness.startServer(restored);
  assert.strictEqual(stable(await views()), stable(before), 'everything reads as it did');
  const [batch] = before.trash.batches;
  await api('POST', `/api/collection/trash/${batch.batch_id}/restore`);
  assert.ok((await api('GET', '/api/collection')).some(c => c.card_id === TRASHED), 'the deleted copy comes back out of the trash');
  // The wishlist card, never owned, was kept: it can be added without a provider.
  await api('POST', '/api/collection', { card_id: WANTED });
  await srv.stop();
}

main()
  .then(async () => { console.log('PASS backuprestore'); await harness.cleanup(db, tmp); })
  .catch(async (err) => { console.error(err); if (srv) { console.error(srv.tail()); await srv.stop(); } await harness.cleanup(db, tmp); process.exit(1); });
