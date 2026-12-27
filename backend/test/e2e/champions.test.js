// End-to-end: Marvel Champions through a real server process, from the first look at its
// packs to a deck, an export and the day after.
//
// MarvelCDB is a local HTTP server that serves test/fixtures/champions (the server is
// pointed at it with MARVELCDB_BASE_URL) and says 304 to whoever has its answer already, as
// the real one does. The rules themselves have their own suites: test/champions.test.js for
// the cards, test/packs.test.js for the packs, test/deckrules.test.js for the decks.
// Never let a test server sync TCGCSV (it has flagged this project for overuse).
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';
const assert = require('assert');
const http = require('http');
const harness = require('./harness');

const tmp = harness.tempDatabase('champions-e2e');
const db = require('../../src/db');

const CARDS = require('../fixtures/champions/cards.json');
const PACKS = require('../fixtures/champions/packs.json');
const HERO = 'champions-01001';
const LAST_MODIFIED = 'Sat, 26 Dec 2026 10:00:00 GMT';

function startMarvelcdb() {
  const hits = [];
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    const body = { '/api/public/packs/': PACKS, '/api/public/cards/': CARDS }[pathname];
    const known = req.headers['if-modified-since'] === LAST_MODIFIED;
    hits.push(`${pathname} ${known ? 304 : body ? 200 : 404}`);
    res.writeHead(known ? 304 : body ? 200 : 404, { 'Content-Type': 'application/json', 'Last-Modified': LAST_MODIFIED });
    res.end(known ? undefined : JSON.stringify(body || {}));
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, hits })));
}

async function waitFor(check, what) {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error(`${what} did not come in time`);
}

let failures = 0;
async function tc(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures++;
    console.error(`FAIL: ${name} - ${err.stack || err.message}`);
  }
}

async function main() {
  // The admin and its session go into the file before the server opens it.
  await harness.prepare(db);
  const admin = await db.get(`SELECT id, share_token FROM users WHERE username = 'admin'`);
  const token = 'champions-e2e-token';
  await db.run(`INSERT OR REPLACE INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+1 day'))`,
    [require('../../src/utils/authHelpers').hashSessionToken(token), admin.id]);

  const { server: marvelcdb, hits } = await startMarvelcdb();
  const env = { MARVELCDB_BASE_URL: `http://127.0.0.1:${marvelcdb.address().port}`, MARVELCDB_GAP_MS: '0' };
  let proc;
  let ok = false;

  try {
    proc = await harness.startServer(tmp, { env });
    ok = true;
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    const api = async (method, url, body) => {
      const res = await fetch(`${proc.base}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* CSV and friends */ }
      return { status: res.status, json, text };
    };
    const get = async (url) => { const r = await api('GET', url); assert.strictEqual(r.status, 200, `${url}: ${r.text}`); return r.json; };
    const packs = async () => new Map((await get('/api/packs?game=champions')).packs.map(p => [p.id, p]));
    const mine = async () => (await get('/api/collection')).filter(c => c.game === 'champions');

    await tc('F9-TC1 startup asks MarvelCDB for nothing', async () => {
      assert.deepStrictEqual(hits, []);
    });

    await tc('F9-TC2 the list of packs fetches the cards on first use, once', async () => {
      const all = await packs();
      assert.strictEqual(all.size, PACKS.length);
      const core = all.get('champions-core');
      assert.deepStrictEqual([core.name, core.kind, core.owned, core.have], ['Core Set', 'Core Set', 0, 0]);
      assert.ok(core.copies > core.cards, 'copies, not only different cards');
      await packs();
      assert.deepStrictEqual([...hits].sort(), ['/api/public/cards/ 200', '/api/public/packs/ 200']);
    });

    await tc('F9-TC3 the packs are its sets, and the search finds a card by the name on it', async () => {
      const sets = await get('/api/sets?game=champions');
      assert.deepStrictEqual(sets.map(s => s.id).sort(), PACKS.map(p => `champions-${p.code}`).sort());
      const cats = await get('/api/search?game=champions&name=Black%20Cat');
      assert.deepStrictEqual(cats.map(c => c.id), ['champions-01002']);
      assert.strictEqual(cats[0].set_name, 'Core Set');
      assert.ok(!cats[0].price_trend, 'nobody prices it');
    });

    let batch;
    let core;
    await tc('F9-TC4 two packs at once, each in a box of its own, with every copy', async () => {
      const all = await packs();
      core = all.get('champions-core');
      const r = await api('POST', '/api/packs/import', { packs: ['champions-core', 'champions-cap'], boxes: true });
      assert.strictEqual(r.status, 200, r.text);
      batch = r.json.batch_id;
      assert.strictEqual(r.json.added, core.copies + all.get('champions-cap').copies);
      assert.strictEqual(r.json.unplaced, 0);
      const boxes = (await get('/api/locations')).filter(l => l.game === 'champions');
      assert.deepStrictEqual(boxes.map(b => [b.name, b.type]), [['Core Set', 'Box'], ['Captain America', 'Box']]);
      const cards = await mine();
      assert.strictEqual(cards.length, r.json.added);
      assert.strictEqual(cards.filter(c => c.card_id === 'champions-01088').length, 4, 'four of the Energy');
      assert.ok(cards.every(c => c.location_id && c.purchase_price == null && c.printing === 'Normal'));
      const after = await packs();
      assert.deepStrictEqual([after.get('champions-core').owned, after.get('champions-cap').owned, after.get('champions-gob').owned], [1, 1, 0]);
      const done = await get('/api/set-completion?set=champions-core&game=champions');
      assert.ok(done.cards.length === core.cards && done.cards.every(c => c.owned > 0), 'the set is complete');
      const scheme = done.cards.find(c => c.id === 'champions-01097');
      assert.strictEqual(scheme.orientation, 'landscape', 'a scheme lies on its side there too');
      assert.ok(scheme.card_text && JSON.parse(scheme.attributes).set === 'Rhino', 'and says what it is when opened');
    });

    await tc('F9-TC5 Undo takes the copies and the new boxes back, and adding again works', async () => {
      const undone = await api('POST', `/api/collection/history/${encodeURIComponent(batch)}/undo`);
      assert.strictEqual(undone.status, 200, undone.text);
      assert.deepStrictEqual(await mine(), []);
      assert.ok(!(await get('/api/locations')).some(l => l.game === 'champions'));
      const again = await api('POST', '/api/packs/import', { packs: ['champions-core'] });
      assert.deepStrictEqual([again.status, again.json.added], [200, core.copies], again.text);
      assert.ok((await mine()).every(c => c.location_id == null), 'unsorted, as asked');
    });

    await tc('F9-TC6 no pack by that id, and nothing goes in', async () => {
      const r = await api('POST', '/api/packs/import', { packs: ['champions-core', 'champions-nope'] });
      assert.deepStrictEqual([r.status, r.json.code], [404, 'pack_not_found'], r.text);
      assert.strictEqual((await mine()).length, core.copies);
      assert.strictEqual((await api('GET', '/api/packs?game=mtg')).status, 400, 'Magic has boosters');
    });

    await tc('F9-TC7 a deck from a MarvelCDB list, with the hero it names without a count', async () => {
      const list = ['Webs', '', 'Spider-Man (Peter Parker)', 'Packs: From Core Set to Core Set', '', 'Allies (2)', '1x Black Cat (Core Set)', '1x Hawkeye (Core Set)', '',
        'Events (5)', '2x Enhanced Spider-Sense (Core Set)', '3x Swinging Web Kick (Core Set)'].join('\n');
      const made = await api('POST', '/api/decks', { name: 'Webs', game: 'champions', format: 'Standard', decklist_text: list });
      assert.strictEqual(made.status, 201, made.text);
      const { cards } = await get(`/api/decks/${made.json.id}`);
      assert.deepStrictEqual(cards.map(c => [c.id, c.quantity]).sort(), [
        [HERO, 1], ['champions-01002', 1], ['champions-01004', 2], ['champions-01005', 3], ['champions-01066', 1],
      ]);
      // A hero's cards come as many as the pack has: no fourth of this one.
      const more = await api('POST', `/api/decks/${made.json.id}/cards`, { card_id: 'champions-01005', quantity: 4 });
      assert.strictEqual(more.status, 400, more.text);
    });

    await tc('F9-TC8 counted in the stats, exported and brought back by its own ids', async () => {
      const stats = await get('/api/stats?game=champions');
      assert.strictEqual(stats.summary.totalCards, core.copies);
      const csv = (await api('GET', '/api/export?format=csv')).text;
      const line = csv.split('\n').find(l => l.startsWith(`"${HERO}","champions"`));
      assert.ok(line && !line.includes('Common'), `without a rarity it hasn't got: ${line || csv.slice(0, 300)}`);
      const back = await api('POST', '/api/import', { format: 'csv', data: csv });
      assert.deepStrictEqual([back.status, back.json.count], [200, core.copies], back.text);
      const cards = await mine();
      assert.strictEqual(cards.length, 2 * core.copies);
      assert.strictEqual(cards.filter(c => c.card_id === HERO).length, 2);
    });

    await tc('F9-TC9 a public share shows the cards', async () => {
      assert.strictEqual((await api('PUT', '/api/auth/settings', { share_enabled: true })).status, 200);
      const res = await fetch(`${proc.base}/api/shared/${admin.share_token}`);
      assert.strictEqual(res.status, 200);
      assert.ok((await res.text()).includes(HERO));
    });

    await tc('F9-TC10 the next refresh asks once, and is told that nothing changed', async () => {
      await proc.stop();
      // Due at the next start; the file is written while no server has it open.
      await db.run(`DELETE FROM job_runs WHERE name = 'sets-refresh'`);
      hits.length = 0;
      proc = await harness.startServer(tmp, { env });
      await waitFor(() => hits.length, 'the refresh');
      assert.strictEqual((await packs()).get('champions-core').owned, 2);
      assert.deepStrictEqual(hits, ['/api/public/cards/ 304']);
    });
  } finally {
    // A server that never came up is in startServer's error, log and all.
    if (proc) {
      await proc.stop();
      if (failures || !ok) console.error(proc.tail(40));
    }
    marvelcdb.close();
    await harness.cleanup(db, tmp);
  }
  if (failures) {
    console.error(`${failures} Marvel Champions e2e case(s) failed.`);
    process.exit(1);
  }
  process.exit(0);
}

main().catch(err => { console.error(err); process.exit(1); });
