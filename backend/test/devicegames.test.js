// Riftbound and Marvel Champions on a phone without a server (src/embedded).
//
// Both download their whole card list the first time a page needs it. On a phone the page
// that asked holds the one turn at the database (embedded/units.js), so unless the download
// is a job of its own, everything else in the app waits for it: minutes, when RiftCodex is
// slow. And Android's web view can't pass on a "not changed" (304), so a phone must not ask
// for one.
//
// Offline: both providers are axios adapters answering from fixtures/.
// Run: `node test/devicegames.test.js`
const assert = require('assert');

process.env.MARVELCDB_BASE_URL = 'https://marvelcdb.example.test';
process.env.MARVELCDB_GAP_MS = '0';
process.env.RIFTCODEX_GAP_MS = '0';

const { loadEmbedded, gate, sleep } = require('./deviceHarness');

let cardWrites = 0;
let onCardWrite = () => {};
const { embedded, db, cleanup } = loadEmbedded('devicegames', {
  observe(sql) {
    if (!/^\s*INSERT INTO card_cache/i.test(sql)) return;
    cardWrites++;
    onCardWrite();
  },
});
const marvelcdb = require('../src/marvelcdbApi');
const riftcodex = require('../src/riftcodexApi');

// --- the providers, as Android's web view lets them through
const CARDS = '/api/public/cards/?encounter=1';
const PACKS = '/api/public/packs/';
const champions = { rows: require('./fixtures/champions/cards.json'), changed: 'Mon, 16 Nov 2026 13:43:03 GMT' };
const RIFTBOUND = { '/cards': require('./fixtures/riftbound/cards.json'), '/sets': require('./fixtures/riftbound/sets.json').items };

const asked = [];
let download = null;   // set by a test: { started, done }, gates around every answer
async function arrives(config, data, headers = {}) {
  asked.push(config.url);
  if (download) {
    download.started.open();
    await download.done.promise;
  }
  if (config.headers.get('If-Modified-Since') === headers['last-modified'] && headers['last-modified']) {
    throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK', config });
  }
  return { status: 200, statusText: 'OK', headers, config, data };
}
marvelcdb.client.defaults.adapter = (config) => arrives(
  config, config.url === CARDS ? champions.rows : require('./fixtures/champions/packs.json'),
  config.url === CARDS ? { 'last-modified': champions.changed } : {}
);
riftcodex.client.defaults.adapter = (config) => {
  const items = RIFTBOUND[config.url];
  return arrives(config, { items, total: items.length, page: 1, size: 100, pages: 1 });
};

let token;
async function call(method, url, body) {
  const headers = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await embedded.handle({ method, url, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { ...res, json: res.body ? JSON.parse(res.body) : null };
}
async function ok(...args) {
  const res = await call(...args);
  assert.ok(res.status < 300, `${args[0]} ${args[1]}: ${res.status} ${res.body}`);
  return res.json;
}
const within = (promise, ms) => Promise.race([promise, sleep(ms).then(() => 'still waiting')]);

// A request that keeps its turn until the test is done with it.
let busy = null;
embedded.app.post('/api/__device-games-test/busy', async (req, res) => {
  busy.started.open();
  await busy.done.promise;
  res.json({});
});

// Two pages ask for the game's cards. Until they are here the app does other things, the
// cards are written when no request has its turn, and both pages are answered from the one
// download.
async function firstUse(url, requests) {
  asked.length = 0;
  cardWrites = 0;
  download = { started: gate(), done: gate() };
  busy = { started: gate(), done: gate() };
  try {
    const pages = [call('GET', url), call('GET', url)];
    await download.started.promise;
    const note = await within(call('POST', '/api/notes', { title: `written during ${url}` }), 2000);
    assert.strictEqual(note.status, 201, `a note is saved while ${url} downloads the cards`);

    const other = call('POST', '/api/__device-games-test/busy', {});
    await busy.started.promise;
    download.done.open();
    await sleep(100);
    assert.strictEqual(cardWrites, 0, 'the cards wait for the request that has its turn');
    busy.done.open();
    assert.strictEqual((await other).status, 200);

    const [first, second] = await Promise.all(pages);
    assert.strictEqual(first.status, 200, first.body);
    assert.deepStrictEqual(second.json, first.json);
    assert.deepStrictEqual(asked, requests, 'one download for both');
    return first.json;
  } finally {
    download.done.open();
    busy.done.open();
    download = null;
  }
}

async function testRiftbound() {
  const sets = await firstUse('/api/sets?game=riftbound', ['/sets', '/cards']);
  assert.ok(sets.some(s => s.id === 'riftbound-ogn' && s.name === 'Origins'), JSON.stringify(sets.map(s => s.id)));
  const cards = await ok('GET', '/api/search?game=riftbound&set=UNL');
  assert.ok(cards.length > 0 && cards.every(c => c.game === 'riftbound'));
  await ok('POST', '/api/collection', { card_id: cards[0].id, game: 'riftbound' });
}

async function testMarvelChampions() {
  // Over 4,000 cards: a request made while they are written is answered between two products.
  let between;
  onCardWrite = () => { between ||= call('POST', '/api/notes', { title: 'between' }).then(res => [res.status, cardWrites]); };
  const { packs } = await firstUse('/api/packs?game=champions', [CARDS, PACKS]);
  onCardWrite = () => {};
  assert.deepStrictEqual([await between, cardWrites], [[201, 1], packs.length]);
  assert.deepStrictEqual(packs.map(p => [p.name, p.copies]).slice(0, 2), [['Core Set', 25], ['Captain America', 3]]);

  // Two packs, each to a box of its own, and back again.
  const made = await ok('POST', '/api/packs/import', { packs: ['champions-core', 'champions-cap'], boxes: true });
  assert.deepStrictEqual([made.added, made.unplaced], [28, 0]);
  const boxes = async () => (await ok('GET', '/api/locations')).map(l => l.name).filter(name => /Core Set|Captain America/.test(name)).sort();
  assert.deepStrictEqual(await boxes(), ['Captain America', 'Core Set']);
  const owned = async () => (await ok('GET', '/api/packs?game=champions')).packs.filter(p => p.owned).map(p => p.id);
  assert.deepStrictEqual(await owned(), ['champions-core', 'champions-cap']);
  await ok('POST', `/api/collection/history/${made.batch_id}/undo`);
  assert.deepStrictEqual(await owned(), []);
  assert.deepStrictEqual((await ok('GET', '/api/auth/me')).user.owned_games, ['riftbound'], 'what Undo left');
}

// The weekly refresh, with the cards here since the last test.
async function testChecksForNewCards() {
  const check = () => embedded.background('set refresh', () => marvelcdb.refreshCatalogue());
  asked.length = 0;
  cardWrites = 0;
  assert.strictEqual(await check(), 0, 'nothing new, and no error');
  assert.deepStrictEqual([asked, cardWrites], [[CARDS], 0], 'nor anything written');

  const card = champions.rows.find(r => r.code === '01088');
  champions.rows = [...champions.rows, { ...card, code: '01089', position: 89, name: 'Genius' }];
  champions.changed = 'Tue, 17 Nov 2026 08:00:00 GMT';
  assert.ok(await check() > 0);
  assert.strictEqual((await db.get(`SELECT name FROM card_cache WHERE id = 'champions-01089'`)).name, 'Genius');
}

async function testNoProviderIsAskedForChangesOnly() {
  let sent;
  const provider = require('axios').create({
    adapter: async (config) => { sent = config.headers; return { status: 200, statusText: 'OK', headers: {}, config, data: '' }; },
  });
  await provider.get('/feed.json', { headers: { 'If-None-Match': '"1"', 'if-modified-since': champions.changed, Accept: 'text/plain' } });
  assert.deepStrictEqual([sent.has('If-None-Match'), sent.has('If-Modified-Since'), sent.get('Accept')], [false, false, 'text/plain']);
}

async function main() {
  try {
    ({ token } = await embedded.start({ background: false }));
    await testRiftbound();
    await testMarvelChampions();
    await testChecksForNewCards();
    await testNoProviderIsAskedForChangesOnly();
  } finally {
    await cleanup();
  }
}

main()
  .then(() => console.log('Riftbound and Marvel Champions on a phone: check passed'))
  .catch(error => { console.error(error); process.exitCode = 1; });
