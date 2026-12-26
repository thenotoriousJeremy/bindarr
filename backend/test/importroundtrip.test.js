// A collection goes out and comes back as it was.
//
// Bindarr's own CSV and JSON exports carry everything a copy can say: notes, the
// for-trade flag, favorite, grader, grade and cert number, the owner's value for
// the copy, the signed/altered/misprint/proxy flags, the Etched finish and tags
// (by name, made on import where missing), and import back to the same copies.
// Importing a file twice reports its slabs, whose cert numbers are already held,
// row by row, and imports the rest.
//
// The other apps' layouts write each app's own header row, identical copies as one
// line with its count and tradelist count, and each app's words for finishes and
// grades (TCGplayer and Dragon Shield no longer flatten Reverse Holofoil and 1st
// Edition to Normal); a Magic app's file comes back in through its preset as the
// same cards, finishes and grades. Downloads are named bindarr_collection_*.
// Offline: Scryfall is answered by an axios adapter. Run: `node test/importroundtrip.test.js`
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const tmpDb = path.join(os.tmpdir(), `bindarr-importroundtrip-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(tmpDb + suffix); } catch { /* nothing to remove */ }
}
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;
process.env.SCRYFALL_GAP_SCALE = '0';

const axios = require('axios');
const express = require('express');
const db = require('../src/db');
const scryfallApi = require('../src/scryfallApi');
const { generateExportCSV } = require('../src/utils/csvExporters');
const { readCsv } = require('../src/utils/csvMappers');

axios.defaults.adapter = async (config) => { throw new Error(`Unexpected network request: ${config.url}`); };

const TUTOR = 'mtg-aaaaaaaa-0000-4000-8000-000000000001';
const RING = 'mtg-aaaaaaaa-0000-4000-8000-000000000002';
const SPRIG = 'tcgdex-en-sv01-001';
const ARIEL = 'lorcana-crd_ariel';
const CARDS = [
  [TUTOR, 'Demonic Tutor', 'mtg', 'cmm', 'Commander Masters', '509', 'mythic'],
  [RING, 'Sol Ring', 'mtg', 'c21', 'Commander 2021', '263', 'uncommon'],
  [SPRIG, 'Sprigatito', 'pokemon', 'sv01', 'Scarlet & Violet', '001', 'Common'],
  [ARIEL, 'Ariel - On Human Legs', 'lorcana', 'lorcana-1', 'The First Chapter', '1', 'Uncommon'],
];

// Scryfall's /cards/collection over the two Magic cards, by id or set + number.
scryfallApi.client.defaults.adapter = async (config) => {
  if (config.url !== '/cards/collection') throw new Error(`Unexpected Scryfall request: ${config.url}`);
  const { identifiers } = JSON.parse(config.data);
  const catalogue = CARDS.filter(c => c[2] === 'mtg').map(([id, name, , set, setName, number, rarity]) => ({
    id: id.slice(4), name, set, set_name: setName, collector_number: number, lang: 'en', rarity,
    prices: { usd: '30.00', usd_foil: '60.00', usd_etched: '45.00' }, image_uris: { normal: `https://cards.scryfall.io/${number}.jpg` },
  }));
  const find = (i) => catalogue.find(c => (i.id ? c.id === i.id : c.set === String(i.set).toLowerCase() && c.collector_number === String(i.collector_number)));
  return {
    data: { object: 'list', data: identifiers.map(find).filter(Boolean), not_found: identifiers.filter(i => !find(i)) },
    status: 200, statusText: 'OK', headers: {}, config,
  };
};

let server;
let base;
const users = new Map();
async function makeUser(name) {
  const id = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES (?, 'x', 'member', ?)`, [name, `tok-${name}`])).lastID;
  const user = { id, username: name, role: 'member', tcg_api_key: '', value_by_condition: 1, condition_factors: null, default_price_paid: 1 };
  users.set(id, user);
  return user;
}

function startApp() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use((req, res, next) => { req.user = users.get(Number(req.headers['x-user'])); next(); });
  app.use('/api', require('../src/routes/importExport'));
  return new Promise(resolve => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

async function call(user, method, url, body) {
  const res = await fetch(base + url, {
    method, headers: { 'Content-Type': 'application/json', 'x-user': String(user.id) }, body: body && JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* a CSV */ }
  return { status: res.status, text, json, disposition: res.headers.get('content-disposition') };
}

// One copy, every column it has.
async function addCopy(user, fields, tags = []) {
  const copy = {
    condition: 'Near Mint', printing: 'Normal', language: 'English', purchase_price: null, notes: '', is_trade: 0, favorite: 0,
    signed: 0, altered: 0, misprint: 0, proxy: 0, grader: 'Raw', grade: null, cert_number: null,
    market_value: null, market_value_source: null, market_value_at: null, added_at: '2024-01-02 03:04:05', ...fields,
  };
  const game = CARDS.find(c => c[0] === copy.card_id)[2];
  const columns = Object.keys(copy);
  const { lastID } = await db.run(
    `INSERT INTO collection (user_id, game, quantity, ${columns.join(', ')}) VALUES (?, ?, 1, ${columns.map(() => '?').join(', ')})`,
    [user.id, game, ...columns.map(c => copy[c])]
  );
  for (const name of tags) {
    await db.run(`INSERT OR IGNORE INTO tags (user_id, name) VALUES (?, ?)`, [user.id, name]);
    const tag = await db.get(`SELECT id FROM tags WHERE user_id = ? AND name = ?`, [user.id, name]);
    await db.run(`INSERT INTO collection_tags (collection_id, tag_id) VALUES (?, ?)`, [lastID, tag.id]);
  }
  return lastID;
}

const FIELDS = ['card_id', 'game', 'condition', 'printing', 'language', 'purchase_price', 'notes', 'is_trade', 'favorite',
  'signed', 'altered', 'misprint', 'proxy', 'grader', 'grade', 'cert_number', 'market_value', 'market_value_source', 'added_at'];
// A user's copies, every field a round trip must keep, in an order that does not
// depend on ids.
async function copiesOf(user) {
  const rows = await db.all(
    `SELECT c.*, (SELECT group_concat(name, '|') FROM (SELECT t.name FROM collection_tags ct JOIN tags t ON t.id = ct.tag_id
                  WHERE ct.collection_id = c.id ORDER BY t.name)) AS tag_names
       FROM collection c WHERE c.user_id = ?`,
    [user.id]
  );
  return rows.map(r => ({ ...Object.fromEntries(FIELDS.map(f => [f, r[f]])), tags: r.tag_names || '' }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

async function seed(owner) {
  // Two etched Tutors alike but for one being up for trade, signed and noted.
  await addCopy(owner, {
    card_id: TUTOR, printing: 'Etched', purchase_price: 40, is_trade: 1, favorite: 1, signed: 1,
    notes: 'Line one\nline "two", with a comma', added_at: '2021-04-23 10:15:00',
  }, ['Commander', 'Trade, binder']);
  await addCopy(owner, { card_id: TUTOR, printing: 'Etched', purchase_price: 40, added_at: '2022-05-06 07:08:09' }, ['Commander', 'Trade, binder']);
  // A slab, valued by its owner.
  await addCopy(owner, {
    card_id: RING, grader: 'PSA', grade: 10, cert_number: 'C-123', market_value: 250, market_value_source: 'manual',
    market_value_at: '2024-06-01 00:00:00',
  });
  // A played Japanese foil proxy, misprinted and altered, that cost nothing.
  await addCopy(owner, {
    card_id: RING, printing: 'Holofoil', condition: 'Lightly Played', language: 'Japanese', proxy: 1, misprint: 1, altered: 1, purchase_price: 0,
  });
  await addCopy(owner, { card_id: SPRIG, printing: 'Reverse Holofoil', condition: 'Moderately Played', purchase_price: 0.5 }, ['Binder 1']);
  await addCopy(owner, { card_id: SPRIG, printing: '1st Edition', condition: 'Heavily Played', language: 'French' });
  await addCopy(owner, { card_id: ARIEL, printing: 'Holofoil', condition: 'Damaged', language: 'German' });
}

async function testOwnFormats(owner) {
  const csv = await call(owner, 'GET', '/api/export?format=csv');
  assert.strictEqual(csv.status, 200);
  assert.strictEqual(csv.disposition, 'attachment; filename=bindarr_collection_internal.csv', 'named for Bindarr, not pokedexrr');
  const sheet = readCsv(csv.text);
  assert.deepStrictEqual(sheet.headers.slice(17), [
    'Copy Value', 'Notes', 'For Trade', 'Favorite', 'Grader', 'Grade', 'Cert Number', 'Signed', 'Altered', 'Misprint', 'Proxy', 'Tags', 'Page Number',
  ], 'the new columns follow every older one');
  assert.strictEqual(sheet.rows.length, 7, 'a row per copy');
  const tutorRow = sheet.rows.find(r => r.cells.Notes);
  assert.deepStrictEqual([tutorRow.cells.Notes, tutorRow.cells.Tags, tutorRow.cells['For Trade'], tutorRow.cells.Printing],
    ['Line one\nline "two", with a comma', 'Commander; Trade, binder', 'Yes', 'Etched']);

  const fromCsv = await makeUser('from-csv');
  const back = await call(fromCsv, 'POST', '/api/import', { format: 'csv', data: csv.text });
  assert.strictEqual(back.status, 200, back.text);
  assert.strictEqual(back.json.count, 7);
  assert.strictEqual(back.json.tags_created, 3, 'tags made by name where missing');
  assert.deepStrictEqual(await copiesOf(fromCsv), await copiesOf(owner), 'the CSV export imports back to the same copies');

  const json = await call(owner, 'GET', '/api/export?format=json');
  assert.strictEqual(json.disposition, 'attachment; filename=bindarr_collection_internal.json');
  const tutor = json.json.find(r => r.notes);
  assert.deepStrictEqual(tutor.tags, ['Commander', 'Trade, binder']);
  assert.deepStrictEqual([tutor.is_trade, tutor.favorite, tutor.signed, tutor.market_price], [1, 1, 1, 45], 'the etched price is the market price');
  const fromJson = await makeUser('from-json');
  const jsonBack = await call(fromJson, 'POST', '/api/import', { format: 'json', data: json.json });
  assert.strictEqual(jsonBack.status, 200, jsonBack.text);
  assert.deepStrictEqual(await copiesOf(fromJson), await copiesOf(owner), 'the JSON export imports back to the same copies');

  // The same file again into the same account: the slab is already there.
  const twice = await call(owner, 'POST', '/api/import', { format: 'csv', data: csv.text });
  assert.strictEqual(twice.status, 200, twice.text);
  assert.strictEqual(twice.json.count, 6, 'every copy but the slab');
  const slabRow = sheet.rows.find(r => r.cells['Cert Number'] === 'C-123').row;
  assert.deepStrictEqual(twice.json.cert_conflicts.map(c => [c.row, c.grader, c.cert, c.held_by]), [[slabRow, 'PSA', 'C-123', 'Sol Ring']],
    'reported for its row, never failing the file');
  console.log('PASS: Bindarr\'s CSV and JSON exports import back to the same copies');
}

// Empty pockets and page breaks come back into a container that is new or empty.
async function testPockets() {
  const owner = await makeUser('pockets');
  const binder = (await db.run(`INSERT INTO locations (name, type, sort_order, user_id) VALUES ('Gaps', 'Binder', 'custom', ?)`, [owner.id])).lastID;
  const pages = [];
  for (const idx of [1, 2, 3]) pages.push((await db.run(`INSERT INTO compartments (location_id, idx, capacity, label) VALUES (?, ?, 12, ?)`, [binder, idx, idx === 3 ? 'Holos' : null])).lastID);
  const put = (card, page, slot) => addCopy(owner, { card_id: card, location_id: binder, compartment_id: pages[page - 1], position: slot * 1000 });
  await put(TUTOR, 1, 2);
  await put(RING, 1, 11);
  await put(SPRIG, 2, 1);
  await put(SPRIG, 2, 1); // two of one card in one pocket
  await put(ARIEL, 3, 5);
  const where = async (user) => (await db.all(
    `SELECT c.card_id, cp.idx, c.position FROM collection c JOIN compartments cp ON cp.id = c.compartment_id
      WHERE c.user_id = ? ORDER BY cp.idx, c.position, c.card_id`, [user.id])).map(r => [r.card_id, r.idx, r.position]);
  const csv = (await call(owner, 'GET', '/api/export?format=csv')).text;
  const json = (await call(owner, 'GET', '/api/export?format=json')).json;
  for (const [name, body] of [['csv', { format: 'csv', data: csv }], ['json', { format: 'json', data: json }]]) {
    const to = await makeUser(`pockets-${name}`);
    const res = await call(to, 'POST', '/api/import', { ...body, place: 'file', make_places: true });
    assert.strictEqual(res.status, 200, res.text);
    assert.deepStrictEqual(await where(to), await where(owner), `${name}: the same pages and pockets`);
  }
  // A container with something in it files them as it always has.
  const busy = await makeUser('pockets-busy');
  await call(busy, 'POST', '/api/import', { format: 'csv', data: csv, place: 'file', make_places: true });
  await call(busy, 'POST', '/api/import', { format: 'csv', data: csv, place: 'file' });
  assert.strictEqual((await where(busy)).length, 10, 'the second file is put away too');
  console.log('PASS: pockets and page breaks survive an export and import');
}

async function testOtherApps(owner) {
  const expect = {
    moxfield: 'Count,Tradelist Count,Name,Edition,Condition,Language,Foil,Tags,Last Modified,Collector Number,Alter,Proxy,Purchase Price',
    archidekt: 'Quantity,Name,Finish,Condition,Date Added,Language,Purchase Price,Tags,Edition Name,Edition Code,Multiverse Id,Scryfall ID,Collector Number',
    deckbox: 'Count,Tradelist Count,Name,Edition,Edition Code,Card Number,Condition,Language,Foil,Signed,Artist Proof,Altered Art,Misprint,Promo,Textless,Printing Id,Printing Note,Tags,My Price',
    manabox: 'Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Condition,Language,Purchase price currency',
    dragonshield: 'Folder Name,Quantity,Trade Quantity,Card Name,Set Code,Set Name,Card Number,Condition,Printing,Language,Price Bought,Date Bought,LOW,MID,MARKET',
    tcgplayer: 'Quantity,Name,Simple Name,Set,Card Number,Set Code,Printing,Condition,Language,Rarity,Product ID,SKU',
  };
  const files = {};
  for (const [app, header] of Object.entries(expect)) {
    const res = await call(owner, 'GET', `/api/export?format=csv&ecosystem=${app}`);
    assert.strictEqual(res.status, 200, res.text);
    assert.strictEqual(res.disposition, `attachment; filename=bindarr_collection_${app}.csv`);
    assert.strictEqual(res.text.split('\n')[0], header, `${app} writes its own header row`);
    files[app] = readCsv(res.text).rows.map(r => r.cells);
  }
  assert.strictEqual((await call(owner, 'GET', '/api/export?format=csv&ecosystem=myspreadsheet')).status, 400, 'an unknown layout is refused');

  // Moxfield: Magic only; the two etched Tutors on one line, one of them for trade.
  const mox = files.moxfield;
  assert.deepStrictEqual(mox.map(r => r.Name).sort(), ['Demonic Tutor', 'Sol Ring', 'Sol Ring'], 'a Magic app gets the Magic copies');
  const moxTutor = mox.find(r => r.Name === 'Demonic Tutor');
  assert.deepStrictEqual([moxTutor.Count, moxTutor['Tradelist Count'], moxTutor.Foil, moxTutor.Edition, moxTutor['Purchase Price'], moxTutor.Tags, moxTutor['Last Modified']],
    ['2', '1', 'etched', 'cmm', '40.00', 'Commander, Trade, binder', '2022-05-06 07:08:09.000000'], 'identical copies are one line, with the latest change');
  const moxProxy = mox.find(r => r.Proxy === 'True');
  assert.deepStrictEqual([moxProxy.Foil, moxProxy.Condition, moxProxy.Language, moxProxy.Alter], ['foil', 'Good (Lightly Played)', 'Japanese', 'True']);

  // Deckbox: an etched card is a foil there, and the signed Tutor is a line of its own.
  const box = files.deckbox;
  assert.deepStrictEqual(box.filter(r => r.Name === 'Demonic Tutor').map(r => [r.Count, r['Tradelist Count'], r.Signed, r.Foil]),
    [['1', '1', 'signed', 'foil'], ['1', '0', '', 'foil']]);
  const boxProxy = box.find(r => r.Name === 'Sol Ring' && r.Misprint);
  assert.deepStrictEqual([boxProxy.Condition, boxProxy['Altered Art'], boxProxy.Misprint, boxProxy.Edition, boxProxy['Edition Code']],
    ['Proxy', 'altered', 'misprint', 'Commander 2021', 'c21'], 'a proxy is a Deckbox condition');

  // Archidekt: Finish and the earliest date the copies came in.
  const arch = files.archidekt.find(r => r.Name === 'Demonic Tutor');
  assert.deepStrictEqual([arch.Quantity, arch.Finish, arch['Date Added'], arch['Scryfall ID'], arch.Language], ['2', 'Etched', '2021-04-23', TUTOR.slice(4), 'EN']);
  assert.strictEqual(files.archidekt.find(r => r.Finish === 'Foil').Language, 'JP');

  // ManaBox, on Cardmarket's scale.
  const mbProxy = files.manabox.find(r => r.Foil === 'foil');
  assert.deepStrictEqual([mbProxy.Condition, mbProxy.Language, mbProxy.Misprint, mbProxy.Altered, mbProxy['Set code']], ['good', 'ja', 'true', 'true', 'C21']);

  // TCGplayer and Dragon Shield: every finish by its own name, not Normal.
  const tcg = files.tcgplayer;
  assert.deepStrictEqual(tcg.map(r => [r['Simple Name'], r.Printing]).sort(), [
    ['Ariel - On Human Legs', 'Foil'], ['Demonic Tutor', 'Foil'], ['Sol Ring', 'Foil'], ['Sol Ring', 'Normal'],
    ['Sprigatito', '1st Edition'], ['Sprigatito', 'Reverse Holofoil'],
  ]);
  assert.strictEqual(tcg.find(r => r['Simple Name'] === 'Demonic Tutor').Quantity, '2');
  const shield = files.dragonshield;
  assert.deepStrictEqual(shield.map(r => [r['Card Name'], r.Printing, r.Condition, r['Trade Quantity']]).sort(), [
    ['Ariel - On Human Legs', 'Foil', 'Poor', '0'], ['Demonic Tutor', 'Etched', 'NearMint', '1'], ['Sol Ring', 'Foil', 'Good', '0'],
    ['Sol Ring', 'Normal', 'NearMint', '0'], ['Sprigatito', '1st Edition', 'Played', '0'], ['Sprigatito', 'Reverse Holofoil', 'LightPlayed', '0'],
  ]);

  // And each Magic app's file comes back as the same cards, finishes and grades, as
  // far as the app's columns can say them: no app has a slab (it comes back raw);
  // Archidekt and ManaBox have no tradelist or proxy column; Deckbox has no etched
  // finish, and its Proxy condition takes the grade's place.
  const brief = (rows) => rows.filter(r => r.game === 'mtg').map(r => [r.card_id, r.printing, r.condition, r.language, r.is_trade, r.proxy]).sort();
  const expected = {
    moxfield: [
      [TUTOR, 'Etched', 'Near Mint', 'English', 1, 0], [TUTOR, 'Etched', 'Near Mint', 'English', 0, 0],
      [RING, 'Normal', 'Near Mint', 'English', 0, 0], [RING, 'Holofoil', 'Lightly Played', 'Japanese', 0, 1],
    ],
    deckbox: [
      [TUTOR, 'Holofoil', 'Near Mint', 'English', 1, 0], [TUTOR, 'Holofoil', 'Near Mint', 'English', 0, 0],
      [RING, 'Normal', 'Near Mint', 'English', 0, 0], [RING, 'Holofoil', 'Near Mint', 'Japanese', 0, 1],
    ],
    archidekt: [
      [TUTOR, 'Etched', 'Near Mint', 'English', 0, 0], [TUTOR, 'Etched', 'Near Mint', 'English', 0, 0],
      [RING, 'Normal', 'Near Mint', 'English', 0, 0], [RING, 'Holofoil', 'Lightly Played', 'Japanese', 0, 0],
    ],
  };
  expected.manabox = expected.archidekt;
  assert.deepStrictEqual(brief(await copiesOf(owner)).map(r => r.slice(1)), expected.moxfield.map(r => r.slice(1)).sort(),
    "Moxfield's columns can say every one of these but the slab");
  for (const [app, want] of Object.entries(expected)) {
    const res = await call(owner, 'GET', `/api/export?format=csv&ecosystem=${app}`);
    const reader = await makeUser(`from-${app}`);
    const back = await call(reader, 'POST', '/api/import', { format: 'csv', data: res.text });
    assert.strictEqual(back.status, 200, `${app}: ${back.text}`);
    assert.deepStrictEqual(brief(await copiesOf(reader)), want.sort(), `${app} round trip`);
  }
  console.log("PASS: other apps' layouts: their headers, merged copies, their words, and back again");
}

function testMergeRules() {
  const copy = (fields) => ({ card_id: TUTOR, game: 'mtg', name: 'Demonic Tutor', set_code: 'cmm', set_name: 'Commander Masters', collector_number: '509',
    quantity: 1, condition: 'Near Mint', printing: 'Normal', language: 'English', is_trade: 0, tags: [], ...fields });
  const rows = (csv) => readCsv(csv).rows.map(r => r.cells);
  const mox = rows(generateExportCSV([copy({ is_trade: 1 }), copy({}), copy({ purchase_price: 2 }), copy({ condition: 'Damaged' })], 'moxfield'));
  assert.deepStrictEqual(mox.map(r => [r.Count, r['Tradelist Count'], r.Condition, r['Purchase Price']]), [
    ['2', '1', 'Near Mint', ''], ['1', '0', 'Near Mint', '2.00'], ['1', '0', 'Damaged', ''],
  ], 'a different price or grade is another line');
  assert.strictEqual(rows(generateExportCSV([copy({}), copy({})], 'internal')).length, 2, "Bindarr's own layout is a row per copy");
  assert.strictEqual(generateExportCSV([copy({ game: 'pokemon' })], 'moxfield'), '', 'nothing for a Magic app to take');
  console.log('PASS: identical copies merge, anything different stays apart');
}

async function main() {
  await db.initDb();
  for (const [id, name, game, setId, setName, number, rarity] of CARDS) {
    await db.run(
      `INSERT INTO card_cache (id, name, game, set_id, set_name, number, rarity, language, price_trend, price_normal, price_holofoil, price_reverse_holofoil, price_1st_edition, price_etched)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'English', 30, 30, 60, 50, 90, 45)`,
      [id, name, game, setId, setName, number, rarity]
    );
  }
  base = await startApp();
  const owner = await makeUser('owner');
  await seed(owner);
  testMergeRules();
  await testOtherApps(owner);
  await testOwnFormats(owner);
  await testPockets();
  console.log('PASS: importroundtrip.test.js');
}

async function cleanup() {
  if (server && server.listening) await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* already gone */ }
  }
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
