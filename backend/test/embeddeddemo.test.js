// The demo of the phone app (src/embedded/demo): the database it fills, read back
// through the same requests the app makes. For the app stores' reviewers it is all
// there is of Bindarr, so every page has to have something on it.
const assert = require('assert');
const { loadEmbedded } = require('./deviceHarness');

const { embedded, db, cleanup } = loadEmbedded('embeddeddemo');

let token;
async function call(method, url, body) {
  const headers = { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) };
  const res = await embedded.handle({ method, url, headers, body: body && JSON.stringify(body) });
  return { status: res.status, json: res.body ? JSON.parse(res.body) : null };
}
async function ok(method, url, body) {
  const { status, json } = await call(method, url, body);
  assert.ok(status < 300, `${method} ${url}: ${status} ${JSON.stringify(json)}`);
  return json;
}

async function main() {
  ({ token } = await embedded.start({ background: false, demo: true }));

  const cards = await db.all(`SELECT c.*, k.id AS known FROM collection c LEFT JOIN card_cache k ON k.id = c.card_id`);
  assert.ok(cards.length > 60);
  assert.ok(cards.every(card => card.known), 'every copy is of a card in cards.json');
  assert.deepStrictEqual([...new Set(cards.map(card => card.game))].sort(), ['lorcana', 'mtg', 'pokemon']);
  const pockets = cards.filter(card => card.compartment_id).map(card => `${card.compartment_id}|${card.position}`);
  assert.strictEqual(new Set(pockets).size, pockets.length, 'no two copies share a pocket');
  // Pockets count from 1 (position = slot * 1000). A card in pocket 0 is drawn in the first
  // free one, which put the first card of every page last.
  const starts = await db.all(`SELECT MIN(position) AS position FROM collection WHERE compartment_id IS NOT NULL GROUP BY compartment_id`);
  assert.ok(starts.length >= 5 && starts.every(({ position }) => position === 1000), 'every page starts at its first pocket');
  assert.ok(cards.some(card => !card.location_id), 'and some are not put away yet');
  assert.deepStrictEqual(await db.all(`PRAGMA foreign_key_check`), []);

  const places = await ok('GET', '/api/locations');
  assert.strictEqual(places.length, 5, 'the starter binder and box are not among them');
  const decks = await ok('GET', '/api/decks');
  assert.strictEqual(decks.length, 2);
  for (const { id } of decks) assert.ok((await ok('GET', `/api/decks/${id}`)).cards.length >= 10);
  const history = await ok('GET', '/api/stats/history?period=30d');
  assert.ok(new Set(history.map(point => point.value)).size > 3, 'the value over time is a line, not a flat one');
  assert.ok((await ok('GET', '/api/lists')).length >= 2 || (await ok('GET', '/api/lists')).lists?.length >= 2);
  assert.ok(JSON.stringify(await ok('GET', '/api/sealed/purchases')).includes('Elite Trainer Box'));
  assert.ok(JSON.stringify(await ok('GET', '/api/notes')).includes('Card show'));
  assert.ok(JSON.stringify(await ok('GET', '/api/transfers/external')).includes('Mewtwo'));

  const feed = JSON.stringify(await ok('GET', '/api/friends/feed'));
  for (const said of ['Robin', 'Sam', 'Trade binder', 'Umbreon ex']) assert.ok(feed.includes(said), `the feed says ${said}`);
  assert.ok(feed.includes('"pos":1000') && !feed.includes('"pos":0'), "and a friend's page starts at its first pocket");
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM friend_links WHERE address IS NOT NULL`)).n, 0, 'nobody to call');
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM friend_trades WHERE state = 'open'`)).n, 1);
  assert.ok((await db.get(`SELECT COUNT(*) AS n FROM friend_inbox WHERE wants IS NOT NULL`)).n >= 1, 'a post has a card on the wishlist');

  // Opened as the app opens it, with the jobs, it still asks nobody for anything.
  const { defaults } = require('axios');
  const asked = [];
  defaults.adapter = async (config) => { asked.push(config.url); throw new Error('no network'); };
  await embedded.start({ demo: true });
  await embedded.start();   // back from a server
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepStrictEqual(asked, []);
  assert.strictEqual(await Promise.race([embedded.stop().then(() => 'done'), new Promise(resolve => setTimeout(resolve, 1000, 'busy'))]), 'done');

  // It is a collection like any other: changes are kept, and another start adds nothing.
  await ok('POST', '/api/notes', { title: 'Mine', body: '' });
  const { fill } = require('../src/embedded/demo');
  await fill(1, async () => '1');
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM collection`)).n, cards.length);
}

main()
  .then(() => console.log('Embedded demo self-check passed'))
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(cleanup);
