// Old prices are thinned to one a week (utils/priceThinning), and only straight
// after a scheduled backup that was stored: backups off or failing keep every
// price. What the value chart reads inside the window never changes.
//
// No framework — plain node + assert, a real temporary database and a scratch
// BACKUP_DIR. Run: `node test/pricethinning.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bindarr-thinning-test-'));
const tmpDb = path.join(scratch, 'thinning.db');
process.env.DB_PATH = tmpDb;
process.env.BACKUP_DIR = path.join(scratch, 'backups');
process.env.BINDARR_SKIP_PRE_MIGRATION_SNAPSHOT = '1';
delete process.env.PRICE_HISTORY_DAILY_DAYS;

const db = require('../src/db');
const backup = require('../src/backup');
const { thinPriceHistory, dailyDays } = require('../src/utils/priceThinning');

const all = () => db.all(`SELECT card_id, price, currency, recorded_at FROM price_history ORDER BY card_id, recorded_at`);

// Two prices a day for 400 days for three cards; one card changes currency 200
// days ago, and one has nothing newer than 300 days.
async function seed() {
  await db.run(`DELETE FROM price_history`);
  await db.run(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 799),
      c(card, lo, hi) AS (VALUES ('mtg-a', 0, 799), ('mtg-b', 0, 799), ('mtg-stale', 600, 799))
    INSERT INTO price_history (card_id, price, currency, recorded_at)
    SELECT card, i + 1,
           CASE WHEN card = 'mtg-b' AND i > 400 THEN 'EUR' ELSE 'USD' END,
           strftime('%Y-%m-%d %H:%M:%f', 'now', '-' || (i * 12) || ' hours', '-1 minute')
      FROM c JOIN n ON i BETWEEN lo AND hi`);
  return all();
}

// What the chart reads for a card at a moment: the last price at or before it.
const priceAt = (rows, card, currency, at) => {
  const hist = rows.filter(r => r.card_id === card && r.currency === currency);
  let best = hist[0];
  for (const r of hist) if (r.recorded_at <= at) best = r;
  return best && best.price;
};
const stamp = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().replace('T', ' ').slice(0, 23);
const week = (r) => Math.floor((Date.parse(`${r.recorded_at.replace(' ', 'T')}Z`) - Date.parse('2000-01-03T00:00:00Z')) / (7 * 86400000));

const quietly = async (fn) => {
  const { log, error, warn } = console;
  console.log = console.error = console.warn = () => {};
  try { return await fn(); } finally { Object.assign(console, { log, error, warn }); }
};

async function main() {
  await db.initDb();

  assert.deepStrictEqual(dailyDays(undefined), { days: 90 });
  assert.deepStrictEqual(dailyDays(''), { days: 90 });
  assert.deepStrictEqual(dailyDays('0'), { days: 0 });
  assert.deepStrictEqual(dailyDays(' 30 '), { days: 30 });
  for (const bad of ['-1', '9.5', 'ninety', '90d']) {
    assert.strictEqual(dailyDays(bad).days, 0, `${bad} keeps every price`);
    assert.ok(dailyDays(bad).warning);
  }

  let before = await seed();
  assert.strictEqual((await thinPriceHistory({ days: 0 })).removed, 0);
  assert.deepStrictEqual(await all(), before, '0 keeps every price');

  // A backup that cannot be written: nothing is thinned.
  fs.writeFileSync(process.env.BACKUP_DIR, 'a file where the directory should be');
  await assert.rejects(quietly(() => backup.runScheduledBackup()));
  assert.deepStrictEqual(await all(), before, 'no backup, no thinning');
  fs.unlinkSync(process.env.BACKUP_DIR);

  // A backup an admin takes by hand does not thin either.
  await backup.createBackup();
  assert.deepStrictEqual(await all(), before);

  await quietly(() => backup.runScheduledBackup());
  let after = await all();
  assert.ok(after.length < before.length / 2, `${before.length} -> ${after.length}`);
  const kept = new Set(after.map(r => `${r.card_id}|${r.recorded_at}`));
  const has = (r) => kept.has(`${r.card_id}|${r.recorded_at}`);
  const cutoff = stamp(90);
  for (const r of before.filter(r => r.recorded_at >= stamp(89.9))) assert.ok(has(r), 'every price inside 90 days stays');
  const series = new Map();
  for (const r of before) {
    const key = `${r.card_id}|${r.currency}`;
    series.set(key, [...(series.get(key) || []), r]);
  }
  for (const rows of series.values()) {
    assert.ok(has(rows[0]), 'the first price of a card in a currency stays');
    assert.ok(has(rows[rows.length - 1]), 'and the newest');
    const lastOfWeek = new Map();
    for (const r of rows.filter(r => r.recorded_at < cutoff)) lastOfWeek.set(week(r), r);
    for (const r of lastOfWeek.values()) assert.ok(has(r), 'the last price of each older week stays');
    const old = after.filter(r => r.card_id === rows[0].card_id && r.currency === rows[0].currency && r.recorded_at < cutoff);
    assert.ok(old.length <= lastOfWeek.size + 1, 'and nothing else older than the window, bar the first');
  }
  for (const key of series.keys()) {
    const [card, currency] = key.split('|');
    for (let days = 0; days <= 89.75; days += 0.25) {
      assert.strictEqual(priceAt(after, card, currency, stamp(days)), priceAt(before, card, currency, stamp(days)),
        `${key} ${days} days ago reads the same`);
    }
  }
  assert.strictEqual((await thinPriceHistory()).removed, 0, 'a second run finds nothing to do');

  // A shorter window from the environment, one card per transaction.
  await seed();
  const one = await thinPriceHistory({ days: 30, cardsPerBatch: 1 });
  assert.ok(one.removed > 0);
  assert.strictEqual((await thinPriceHistory({ days: 30 })).removed, 0);

  // An applied card-id migration can be undone, so the points the old id brought
  // and the new id's own are thinned apart: each keeps its own weekly prices.
  await db.run(`DELETE FROM price_history`);
  for (const [price, day, hour] of [[1, 2, 1], [2, 2, 2], [3, 2, 3], [4, 3, 1], [5, 3, 2]]) {
    await db.run(`INSERT INTO price_history VALUES ('tcgdex-en-x', ?, ?, 'USD')`, [price, `2024-01-0${day} 0${hour}:00:00`]);
  }
  await db.run(`INSERT INTO pokemon_id_migration_runs (id, target_provider, started_at) VALUES (1, 'tcgdex', '2026-01-01T00:00:00Z')`);
  // Price 3 was the new id's own when the run happened.
  await db.run(`INSERT INTO pokemon_id_migration_undo (run_id, tbl, action, ref, new_id) VALUES (1, 'price_history', 'keep', '2024-01-02 03:00:00', 'tcgdex-en-x')`);
  await thinPriceHistory();
  assert.deepStrictEqual((await all()).map(r => r.price), [1, 3, 5]);
}

main()
  .then(() => { console.log('PASS pricethinning'); db.dbConnection.close(() => fs.rmSync(scratch, { recursive: true, force: true })); })
  .catch(err => { console.error(err); db.dbConnection.close(() => process.exit(1)); });
