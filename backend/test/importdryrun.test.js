// A dry run must tell the truth about an import without writing anything, and a
// wishlist row must not silently become an owned card.
//
// Both matter for the PriceCharting migration: 264 rows cannot be validated by
// importing them and hoping, and a wishlist CSV imported as 'collection' would
// inflate every count and valuation in the app with cards Lane does not own.
// Offline: TCGdex is answered by an axios adapter, same as importresolve.test.js.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-importdryrun-test-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.DEFAULT_ADMIN_PASSWORD = 'test-admin-password';

const axios = require('axios');
const db = require('../src/db');
const tcgdexApi = require('../src/tcgdexApi');
const importRouter = require('../src/routes/importExport');

axios.defaults.adapter = async (config) => { throw new Error(`Unexpected network request: ${config.url}`); };

const SETS = [{ id: 'sv01', name: 'Scarlet & Violet', cardCount: { official: 198, total: 258 } }];
const SPRIGATITO = {
  id: 'sv01-001', localId: '001', name: 'Sprigatito', category: 'Pokemon', rarity: 'Common',
  image: 'https://assets.tcgdex.net/en/sv/sv01/001', set: { id: 'sv01', name: 'Scarlet & Violet' },
};
tcgdexApi.client.defaults.adapter = async (config) => {
  const ok = (data) => ({ data, status: 200, statusText: 'OK', headers: {}, config });
  if (config.url === '/en/sets') return ok(SETS);
  if (config.url === '/en/sets/sv01') return ok({ ...SETS[0], cards: [{ id: 'sv01-001', localId: '001', name: 'Sprigatito' }] });
  if (config.url === '/en/cards/sv01-001') return ok(SPRIGATITO);
  const err = new Error('Not found');
  err.response = { status: 404 };
  throw err;
};

const handler = importRouter.stack.find(layer => layer.route?.path === '/import').route.stack[0].handle;
async function importCsv(data, extra = {}) {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ body: { format: 'csv', data, ...extra }, user: { id: 1, tcg_api_key: '' } }, res);
  return res;
}

async function main() {
  await db.initDb();
  await db.run(`UPDATE app_settings SET pokemon_provider = 'tcgdex' WHERE id = 1`);
  const count = async () => (await db.get(`SELECT COUNT(*) n FROM collection`)).n;

  // 1. A dry run reports what it WOULD do and writes nothing.
  const dry = await importCsv([
    'Name,Set,Number,Quantity',
    'Sprigatito,Scarlet & Violet,1,3',
    'Nobody,Scarlet & Violet,999,2',
  ].join('\n'), { dryRun: true });

  assert.strictEqual(dry.statusCode, 200, JSON.stringify(dry.body));
  assert.strictEqual(dry.body.dryRun, true, 'the response says it was a dry run');
  assert.strictEqual(dry.body.wouldImport, 3, 'quantity expands to one entry per copy');
  assert.deepStrictEqual(dry.body.unresolved.map(r => r.name), ['Nobody'], 'and the bad row is named');
  assert.strictEqual(await count(), 0, 'a dry run must not write anything');

  // 2. The same payload for real behaves as the dry run promised.
  const real = await importCsv(['Name,Set,Number,Quantity', 'Sprigatito,Scarlet & Violet,1,3'].join('\n'));
  assert.strictEqual(real.body.count, 3, 'the real import matches the dry run count');
  assert.strictEqual(await count(), 3);

  // 3. A wishlist row lands as a wishlist entry, not as an owned card.
  const wish = await importCsv([
    'Name,Set,Number,Quantity,List Type',
    'Sprigatito,Scarlet & Violet,1,2,wishlist',
  ].join('\n'));
  assert.strictEqual(wish.statusCode, 200, JSON.stringify(wish.body));
  assert.strictEqual(wish.body.count, 2);
  assert.strictEqual((await db.get(`SELECT COUNT(*) n FROM collection WHERE list_type = 'wishlist'`)).n, 2);
  assert.strictEqual((await db.get(`SELECT COUNT(*) n FROM collection WHERE list_type = 'collection'`)).n, 3,
    'the owned count is untouched by wishlist rows (networth filters on list_type = collection)');

  // 4. Anything else is refused by name, never stored under a made-up list type.
  const bad = await importCsv([
    'Name,Set,Number,Quantity,List Type',
    'Sprigatito,Scarlet & Violet,1,1,sold',
  ].join('\n'));
  assert.strictEqual(bad.statusCode, 400, 'nothing importable is a failed import');
  assert.strictEqual(bad.body.unresolved.length, 1);
  assert.match(String(bad.body.unresolved[0].reason || ''), /list type/i, 'the reason names the problem');
  assert.strictEqual(await count(), 5, 'the bad row was not written');

  // 5. Absent column means 'collection' (every existing export keeps working).
  const plain = await importCsv(['Name,Set,Number,Quantity', 'Sprigatito,Scarlet & Violet,1,1'].join('\n'));
  assert.strictEqual(plain.body.count, 1);
  assert.strictEqual((await db.get(`SELECT list_type FROM collection ORDER BY id DESC LIMIT 1`)).list_type, 'collection');
}

main()
  .then(() => console.log('Import dry-run and list_type self-check passed'))
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => {
    try { db.dbConnection.close(); } catch { /* already closed */ }
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(tmpDb + suffix); } catch { /* not present */ }
    }
  });
