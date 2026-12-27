// Packs (routes/packs.js): the products of a game without boosters, added whole.
//
// Offline: MarvelCDB is an axios adapter answering from fixtures/champions. The copies are
// the point: a pack adds as many of each card as it holds, wherever they are filed, and
// however many packs are added at once, one Undo takes back exactly those.
//
// Run: `node test/packs.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-packs-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.DEFAULT_ADMIN_PASSWORD = 'test-admin-password';
process.env.MARVELCDB_BASE_URL = 'https://marvelcdb.example.test';
process.env.MARVELCDB_GAP_MS = '0';

const db = require('../src/db');
const marvelcdb = require('../src/marvelcdbApi');
const { importLimiter } = require('../src/middleware/auth');
const { undoBatch } = require('../src/utils/collectionHistory');
const router = require('../src/routes/packs');

const ROWS = require('./fixtures/champions/cards.json');
const PACKS = require('./fixtures/champions/packs.json');
let down = true;
marvelcdb.client.defaults.adapter = async (config) => {
  if (down) throw Object.assign(new Error('connect ECONNREFUSED'), { config });
  return { status: 200, statusText: 'OK', headers: {}, config, data: config.url.includes('/packs/') ? PACKS : ROWS };
};

const route = (p, method) => router.stack.find(l => l.route?.path === p && l.route.methods[method]).route;
const list = route('/', 'get').stack.at(-1).handle;
const contents = route('/cards', 'get').stack.at(-1).handle;
const importRoute = route('/import', 'post');
const add = importRoute.stack.at(-1).handle;

let user = 1;
async function call(fn, { query = {}, body = {} } = {}) {
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(b) { this.body = b; return this; } };
  await fn({ query, body, user: { id: user } }, res);
  return res;
}
const ok = async (...args) => { const res = await call(...args); assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body)); return res.body; };
const packs = async () => new Map((await ok(list)).packs.map(p => [p.id, p]));
const copies = () => db.all(`SELECT card_id, quantity, printing, language, purchase_price, game, location_id, compartment_id FROM collection WHERE user_id = ? ORDER BY id`, [user]);
const counted = (rows) => rows.reduce((n, r) => ({ ...n, [r.card_id]: (n[r.card_id] || 0) + r.quantity }), {});

const CAP = { 'champions-03001': 1, 'champions-03002': 1, 'champions-03012': 1 };

async function testList() {
  let res = await call(list);
  assert.strictEqual(res.statusCode, 502, 'no cards here yet, and MarvelCDB does not answer');
  assert.strictEqual(res.body.code, 'packs_unavailable');
  down = false;
  // A second failure within minutes is not asked for again, so the wait is skipped here.
  await marvelcdb.refreshCatalogue();

  const all = await packs();
  assert.deepStrictEqual([...all.keys()], ['core', 'cap', 'gob', 'trors', 'spdr', 'aoa'].map(c => `champions-${c}`), 'in the order they came out');
  assert.deepStrictEqual(all.get('champions-core'), {
    id: 'champions-core', name: 'Core Set', kind: 'Core Set', release_date: '2019-11-01', cards: 16, copies: 25, have: 0, owned: 0,
  });
  assert.strictEqual(all.get('champions-cap').kind, 'Hero Pack');

  res = await call(list, { query: { game: 'mtg' } });
  assert.strictEqual(res.statusCode, 400);
}

async function testContents() {
  const { cards } = await ok(contents, { query: { id: 'champions-core' } });
  assert.deepStrictEqual(cards.slice(0, 4).map(c => [c.number, c.name, c.copies, c.group]), [
    ['1', 'Spider-Man (Peter Parker)', 1, 'Spider-Man'], ['2', 'Black Cat (Felicia Hardy)', 1, 'Spider-Man'],
    ['4', 'Enhanced Spider-Sense', 2, 'Spider-Man'], ['5', 'Swinging Web Kick', 3, 'Spider-Man'],
  ]);
  assert.deepStrictEqual(cards.filter(c => ['66', '88', '94'].includes(c.number)).map(c => c.group), ['Leadership', 'Basic', 'Rhino']);
  assert.strictEqual((await call(contents, { query: { id: 'champions-nope' } })).statusCode, 404);
  assert.strictEqual((await call(contents, { query: { id: 'mtg-fdn' } })).statusCode, 400);
  assert.strictEqual((await call(contents, { query: { id: ['champions-core', 'champions-cap'] } })).statusCode, 400);
}

async function testImport() {
  assert.strictEqual(importRoute.stack[0].handle, importLimiter, 'imports share the import rate limit');

  // One pack: as many of each card as it holds.
  const core = await ok(add, { body: { packs: ['champions-core'] } });
  assert.strictEqual(core.added, 25);
  assert.deepStrictEqual(core.packs, [{ id: 'champions-core', name: 'Core Set' }]);
  assert.deepStrictEqual(core.places, []);
  let mine = await copies();
  assert.strictEqual(mine.length, 25, 'a row for each copy');
  const n = counted(mine);
  assert.deepStrictEqual([n['champions-01001'], n['champions-01005'], n['champions-01043d'], n['champions-01088']], [1, 3, 2, 4]);
  assert.ok(mine.every(r => r.game === 'champions' && r.printing === 'Normal' && r.language === 'English' && r.location_id === null));
  assert.ok(mine.every(r => r.purchase_price === null), 'what one card of a pack cost is not known, rather than nothing');
  let all = await packs();
  assert.deepStrictEqual([all.get('champions-core').owned, all.get('champions-core').have], [1, 25]);
  assert.strictEqual(all.get('champions-cap').have, 0, 'Hawkeye there is another copy than the one in the Core Set');

  // Twice the same: a second one. Asked for twice in one go, it is added once.
  const second = await ok(add, { body: { packs: ['champions-core', 'champions-core'] } });
  assert.strictEqual(second.added, 25);
  assert.strictEqual((await packs()).get('champions-core').owned, 2);
  await undoBatch(user, second.batch_id);

  // Without one of its cards a pack is not whole any more.
  await db.run(`DELETE FROM collection WHERE id = (SELECT MIN(id) FROM collection WHERE card_id = 'champions-01088')`);
  all = await packs();
  assert.deepStrictEqual([all.get('champions-core').owned, all.get('champions-core').have], [0, 24]);

  // Several into one container, and one Undo for all of them. What it has no room for
  // would go to another one, so there is no other.
  await db.run(`DELETE FROM locations`);
  const { lastID: box } = await db.run(`INSERT INTO locations (name, type, game, user_id) VALUES ('Champions', 'Box', 'champions', ?)`, [user]);
  await db.createCompartments(box, 1, 6);
  const three = await ok(add, { body: { packs: ['champions-cap', 'champions-gob', 'champions-aoa'], location_id: box } });
  assert.strictEqual(three.added, 3 + 2 + 3);
  assert.strictEqual(three.unplaced, 2, 'the box holds six');
  mine = (await copies()).slice(24);
  assert.strictEqual(mine.filter(r => r.location_id === box && r.compartment_id).length, 6);
  assert.deepStrictEqual(counted(mine.slice(0, 3)), CAP);
  assert.strictEqual((await undoBatch(user, three.batch_id)).restored, 8);
  assert.strictEqual((await copies()).length, 24, 'what was there before stays');

  // A box of its own for each, gone again with the Undo.
  const before = (await db.get(`SELECT COUNT(*) AS n FROM locations`)).n;
  const boxed = await ok(add, { body: { packs: ['champions-cap', 'champions-gob'], boxes: true, location_id: box } });
  assert.deepStrictEqual(boxed.places.map(p => p.name), ['Captain America', 'The Green Goblin']);
  assert.strictEqual(boxed.unplaced, 0);
  const made = await db.all(`SELECT id, name, type, game FROM locations WHERE id IN (?, ?) ORDER BY id`, boxed.places.map(p => p.id));
  assert.deepStrictEqual(made.map(m => [m.name, m.type, m.game]), [['Captain America', 'Box', 'champions'], ['The Green Goblin', 'Box', 'champions']]);
  assert.deepStrictEqual(counted((await copies()).filter(r => r.location_id === boxed.places[0].id)), CAP);
  await undoBatch(user, boxed.batch_id);
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM locations`)).n, before);

  // Nothing is added where any of it cannot be.
  const stranger = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('other', 'x', 'member', 'other-share')`)).lastID;
  for (const [body, status] of [
    [{}, 400], [{ packs: [] }, 400], [{ packs: 'champions-core' }, 400], [{ packs: ['mtg-fdn'] }, 400], [{ packs: [{ id: 'champions-core' }] }, 400],
    [{ packs: ['champions-core', 'champions-nope'] }, 404], [{ packs: ['champions-core'], location_id: 99999 }, 400],
    [{ packs: Array.from({ length: 201 }, (_, i) => `champions-${i}`) }, 400],
  ]) assert.strictEqual((await call(add, { body })).statusCode, status, JSON.stringify(body).slice(0, 80));
  user = stranger;
  assert.strictEqual((await call(add, { body: { packs: ['champions-core'], location_id: box } })).statusCode, 400, "not into somebody else's box");
  assert.strictEqual((await packs()).get('champions-core').have, 0, 'and what others have is not counted');
  assert.strictEqual((await copies()).length, 0);
}

(async () => {
  try {
    await db.initDb();
    await testList();
    await testContents();
    await testImport();
    console.log('packs self-check passed');
  } finally {
    try { db.dbConnection.close(); } catch { /* already closed */ }
    await new Promise(resolve => db.dbConnection.close(() => resolve()));
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(tmpDb + suffix, { force: true });
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
