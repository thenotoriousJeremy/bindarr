// A sealed unit's price split across the cards pulled from it, by value
// (utils/sealedCostAllocation.js), when the cards are priced in two currencies.
const path = require('path');
const os = require('os');
const fs = require('fs');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-sealed-cost-currency-${process.pid}.db`);
process.env.DB_PATH = tmpDb;

const db = require('../src/db');
const { allocateSealedUnitCost } = require('../src/utils/sealedCostAllocation');

async function split() {
  const user = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('a', 'x', 'member', 'share-a')`)).lastID;
  const purchase = (await db.run(
    `INSERT INTO sealed_purchases (user_id, product_name, game, unit_price, quantity) VALUES (?, 'Box', 'pokemon', 90, 1)`, [user]
  )).lastID;
  const unit = (await db.run(`INSERT INTO sealed_units (purchase_id) VALUES (?)`, [purchase])).lastID;
  const ids = [];
  for (const [card, currency] of [['usd', 'USD'], ['eur', 'EUR']]) {
    await db.run(`INSERT INTO card_cache (id, name, game, price_trend, price_currency) VALUES (?, ?, 'pokemon', 10, ?)`, [card, card, currency]);
    ids.push((await db.run(
      `INSERT INTO collection (user_id, card_id, quantity, sealed_unit_id) VALUES (?, ?, 1, ?)`, [user, card, unit]
    )).lastID);
  }
  const paid = async () => {
    await allocateSealedUnitCost(unit, user, 90, { method: 'weighted' });
    const rows = await db.all(`SELECT purchase_price FROM collection WHERE id IN (?, ?) ORDER BY id`, ids);
    return rows.map(row => row.purchase_price);
  };

  assert.deepStrictEqual(await paid(), [45, 45], 'without a rate the prices are compared as quoted');
  // One euro buys two dollars, so the euro card is worth twice the dollar one.
  await db.run(`INSERT INTO fx_rates (rate_date, currency, rate) VALUES ('2026-11-06', 'USD', 2)`);
  assert.deepStrictEqual(await paid(), [30, 60]);
  console.log('PASS: a sealed cost is split at the day\'s rate');
}

async function main() {
  await db.initDb();
  await split();
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => new Promise(resolve => db.dbConnection.close(() => {
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(tmpDb + suffix); } catch { /* already gone */ }
    }
    resolve();
  })));
