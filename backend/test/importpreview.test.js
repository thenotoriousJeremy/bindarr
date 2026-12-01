// POST /api/import with `preview`, a column mapping, and the cards a preview chose.
//
// A preview reads and resolves every row and writes nothing. The import the person
// then confirms writes what the preview showed: the cards it found (sent back as
// `choices`, so the providers are not asked about those rows again), the card
// picked for each ambiguous row, every copy's finish, grade, flags, tags and trade
// count, and one history batch that takes the whole import back out. A cert number
// the collection already has is reported for its row; the rest of the file goes in.
// Offline: Scryfall and Lorcast are answered by axios adapters.
// Run: `node test/importpreview.test.js`
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const tmpDb = path.join(os.tmpdir(), `bindarr-importpreview-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(tmpDb + suffix); } catch { /* nothing to remove */ }
}
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;
// The HTTP layer is stubbed, so there is no real API to pace against.
process.env.SCRYFALL_GAP_SCALE = '0';

const axios = require('axios');
const express = require('express');
const db = require('../src/db');
const scryfallApi = require('../src/scryfallApi');
const lorcastApi = require('../src/lorcastApi');
const { undoBatch } = require('../src/utils/collectionHistory');

axios.defaults.adapter = async (config) => { throw new Error(`Unexpected network request: ${config.url}`); };
const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'csv', name), 'utf8');

// Scryfall's /cards/collection over a small catalogue, by id or set + number.
const SCRYFALL = [
  ['cmm', '509', 'Demonic Tutor'],
  ['c21', '263', 'Sol Ring'],
  ['2xm', '117', 'Lightning Bolt'],
  ['msc', '755', 'Rescue, Pepper Potts'],
  ['lea', '161', 'Lightning Bolt'],
  ['lea', '232', 'Black Lotus'],
].map(([set, number, name], i) => ({
  id: `aaaaaaaa-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, name, set, set_name: set.toUpperCase(), collector_number: number,
  lang: 'en', rarity: 'rare', prices: { usd: '1.00', usd_foil: '2.00', usd_etched: '3.00' },
  image_uris: { normal: `https://cards.scryfall.io/normal/${i}.jpg` },
}));
const mtg = (set, number) => `mtg-${SCRYFALL.find(c => c.set === set && c.collector_number === number).id}`;
const scryfallCalls = [];
scryfallApi.client.defaults.adapter = async (config) => {
  if (config.url !== '/cards/collection') throw new Error(`Unexpected Scryfall request: ${config.url}`);
  const { identifiers } = JSON.parse(config.data);
  scryfallCalls.push(identifiers.map(i => i.id || `${i.set}:${i.collector_number}`));
  const find = (i) => SCRYFALL.find(c => (i.id ? c.id === i.id : c.set === String(i.set).toLowerCase() && c.collector_number === String(i.collector_number)));
  return {
    data: { object: 'list', data: identifiers.map(find).filter(Boolean), not_found: identifiers.filter(i => !find(i)) },
    status: 200, statusText: 'OK', headers: {}, config,
  };
};

// Lorcast search: set 1 holds Ariel (#1) and two Mickeys numbered 4.
const lorcast = (id, name, version, number) => ({
  id, name, version, collector_number: number, rarity: 'Rare', set: { code: '1', name: 'The First Chapter' },
  prices: { usd: '0.40', usd_foil: '1.20' }, image_uris: { digital: { normal: `https://cards.lorcast.io/${id}.avif` } },
});
const LORCAST = {
  '1|1': [lorcast('crd_ariel', 'Ariel', 'On Human Legs', '1')],
  '1|4': [lorcast('crd_mickey_a', 'Mickey Mouse', 'Brave Little Tailor', '4'), lorcast('crd_mickey_b', 'Mickey Mouse', 'Wayward Sorcerer', '4')],
};
const lorcastCalls = [];
lorcastApi.client.defaults.adapter = async (config) => {
  const q = (config.params && config.params.q) || '';
  lorcastCalls.push(q);
  const number = (q.match(/number:(\S+)/) || [])[1];
  const set = (q.match(/set:(\S+)/) || [])[1];
  return { data: { results: LORCAST[`${set}|${number}`] || [] }, status: 200, statusText: 'OK', headers: {}, config };
};

let server;
let base;
const users = new Map();

async function makeUser(name, extra = {}) {
  const id = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES (?, 'x', 'member', ?)`, [name, `tok-${name}`])).lastID;
  const user = { id, username: name, role: 'member', tcg_api_key: '', value_by_condition: 1, condition_factors: null, default_price_paid: 1, ...extra };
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

async function importAs(user, body) {
  const res = await fetch(`${base}/api/import`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-user': String(user.id) }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

// What a preview must leave alone.
const footprint = async (user) => ({
  copies: (await db.get(`SELECT COUNT(*) n FROM collection WHERE user_id = ?`, [user.id])).n,
  tags: (await db.get(`SELECT COUNT(*) n FROM tags WHERE user_id = ?`, [user.id])).n,
  links: (await db.get(`SELECT COUNT(*) n FROM collection_tags ct JOIN collection c ON c.id = ct.collection_id WHERE c.user_id = ?`, [user.id])).n,
  events: (await db.get(`SELECT COUNT(*) n FROM collection_events WHERE user_id = ?`, [user.id])).n,
  wanted: (await db.get(`SELECT COUNT(*) n FROM card_list_items i JOIN card_lists l ON l.id = i.list_id WHERE l.user_id = ?`, [user.id])).n,
});
const copiesOf = (user, cardId) => db.all(
  `SELECT c.*, (SELECT group_concat(name, '|') FROM (SELECT t.name FROM collection_tags ct JOIN tags t ON t.id = ct.tag_id
                  WHERE ct.collection_id = c.id ORDER BY t.name)) AS tag_names
     FROM collection c WHERE c.user_id = ? AND c.card_id = ? ORDER BY c.id`,
  [user.id, cardId]
);

async function testMoxfieldPreviewThenImport() {
  const owner = await makeUser('mox');
  const data = fixture('moxfield.csv');
  const empty = await footprint(owner);

  const preview = await importAs(owner, { format: 'csv', data, preview: true });
  assert.strictEqual(preview.status, 200, JSON.stringify(preview.body));
  const p = preview.body;
  assert.strictEqual(p.preview, true);
  assert.deepStrictEqual([p.kind, p.preset, p.detected], ['csv', 'moxfield', 'moxfield']);
  assert.deepStrictEqual(await footprint(owner), empty, 'a preview writes nothing');
  assert.strictEqual(scryfallCalls.length, 1, 'every Magic row in one Scryfall batch');

  const s = p.summary;
  assert.strictEqual(s.copies, 7);
  assert.strictEqual(s.cards, 4);
  assert.deepStrictEqual(s.finishes, { Etched: 1, Holofoil: 3, Normal: 3 });
  assert.deepStrictEqual(s.games, { mtg: 7 });
  assert.deepStrictEqual(s.flags, { signed: 0, altered: 2, misprint: 0, proxy: 1, favorite: 0, for_trade: 3 });
  assert.deepStrictEqual(s.tags, [{ name: 'Ramp', new: true }, { name: 'Commander staples', new: true }]);
  assert.deepStrictEqual([s.unmatched_rows, s.ambiguous_rows, s.cert_conflicts, s.skipped_zero], [1, 0, 0, 0]);
  assert.strictEqual(p.matched_total, 4);
  const ring = p.matched.find(r => r.name === 'Sol Ring');
  assert.deepStrictEqual(
    [ring.row, ring.card_id, ring.set, ring.number, ring.quantity, ring.trade, ring.printing, ring.condition, ring.language, ring.tags],
    [3, mtg('c21', '263'), 'c21', '263', 3, 2, 'Holofoil', 'Lightly Played', 'English', ['Ramp', 'Commander staples']]
  );
  assert.deepStrictEqual(p.matched.find(r => r.name === 'Lightning Bolt').flags, ['altered']);
  const [missing] = p.unmatched;
  assert.deepStrictEqual([missing.row, missing.name, missing.set, missing.number, missing.reason, missing.raw.Edition],
    [6, 'Not A Card', 'mh3', '999', 'not_found', 'mh3'], 'an unmatched row comes back as the file had it');
  assert.strictEqual(Object.keys(p.resolved).length, 4, 'the card found for each matched row, by key');

  // The import, with the preview's cards: only the row the preview could not
  // match is asked about again.
  const done = await importAs(owner, { format: 'csv', data, choices: p.resolved });
  assert.strictEqual(done.status, 200, JSON.stringify(done.body));
  assert.deepStrictEqual(scryfallCalls[1], ['mh3:999'], 'the matched rows were not looked up a second time');
  const r = done.body;
  assert.strictEqual(r.count, 7);
  assert.strictEqual(r.tags_created, 2);
  assert.deepStrictEqual(r.unresolved.map(u => [u.row, u.name, u.reason]), [[6, 'Not A Card', 'not_found']]);
  assert.match(r.message, /Successfully imported 7 items\. 2 new tags were created\./);
  assert.match(r.batch_id, /^[0-9a-f-]{36}$/);

  const rings = await copiesOf(owner, mtg('c21', '263'));
  assert.deepStrictEqual(rings.map(c => [c.printing, c.condition, c.is_trade, c.purchase_price, c.tag_names]), [
    ['Holofoil', 'Lightly Played', 1, 1.1, 'Commander staples|Ramp'],
    ['Holofoil', 'Lightly Played', 1, 1.1, 'Commander staples|Ramp'],
    ['Holofoil', 'Lightly Played', 0, 1.1, 'Commander staples|Ramp'],
  ], 'three copies, two of them on the tradelist, each tagged');
  const [tutor] = await copiesOf(owner, mtg('cmm', '509'));
  assert.deepStrictEqual([tutor.printing, tutor.is_trade, tutor.purchase_price], ['Etched', 1, 40]);
  const bolts = await copiesOf(owner, mtg('2xm', '117'));
  assert.deepStrictEqual(bolts.map(c => [c.language, c.condition, c.altered, c.purchase_price]), [
    ['Japanese', 'Moderately Played', 1, 0.75], ['Japanese', 'Moderately Played', 1, 0.75],
  ], 'no price paid in the file: the copy is given its value that day (1.00 less MP\'s 25%)');
  const [rescue] = await copiesOf(owner, mtg('msc', '755'));
  assert.deepStrictEqual([rescue.proxy, rescue.language, rescue.condition, rescue.game], [1, 'Chinese (Traditional)', 'Heavily Played', 'mtg']);

  const events = await db.all(`SELECT event, batch_id, changes FROM collection_events WHERE user_id = ?`, [owner.id]);
  assert.strictEqual(events.length, 7, "an 'added' event per copy");
  assert.ok(events.every(e => e.event === 'added' && e.batch_id === r.batch_id), 'all in the one batch');
  assert.ok(events.every(e => JSON.parse(e.changes).created), 'each says it made the copy, so an undo removes it');

  const undone = await undoBatch(owner.id, r.batch_id);
  assert.strictEqual(undone.restored, 7);
  assert.strictEqual((await footprint(owner)).copies, 0, 'undoing the batch takes the whole import back out');
  console.log('PASS: a Moxfield file is previewed, then imported with the cards the preview found');
}

async function testMappingAndAmbiguousRows() {
  const owner = await makeUser('mapped');
  const data = 'Karte,Set-Nr,Nummer,Anzahl,Ausführung\nAriel - On Human Legs,1,1,2,foil\nMickey Mouse,1,4,1,normal\nNobody Here,1,99,1,normal\n';

  const ask = await importAs(owner, { format: 'csv', data, preview: true });
  assert.strictEqual(ask.status, 200, JSON.stringify(ask.body));
  assert.strictEqual(ask.body.needs_mapping, true, 'columns nobody knows: the preview asks which is which');
  assert.deepStrictEqual(ask.body.headers, ['Karte', 'Set-Nr', 'Nummer', 'Anzahl', 'Ausführung']);
  assert.strictEqual(ask.body.samples[0].Karte, 'Ariel - On Human Legs');
  assert.strictEqual(lorcastCalls.length, 0, 'nothing is looked up before the columns are known');

  const mapping = { name: 'Karte', set_code: 'Set-Nr', number: 'Nummer', quantity: 'Anzahl', finish: 'Ausführung' };
  const preview = await importAs(owner, { format: 'csv', data, mapping, game: 'lorcana', preview: true });
  assert.strictEqual(preview.status, 200, JSON.stringify(preview.body));
  const p = preview.body;
  assert.strictEqual(p.preset, 'mapped');
  assert.deepStrictEqual(p.matched.map(m => [m.name, m.game, m.printing, m.quantity]), [['Ariel - On Human Legs', 'lorcana', 'Holofoil', 2]]);
  assert.strictEqual(p.ambiguous.length, 1);
  const [mickey] = p.ambiguous;
  assert.deepStrictEqual([mickey.rows, mickey.name, mickey.quantity], [[3], 'Mickey Mouse', 1]);
  assert.deepStrictEqual(mickey.candidates.map(c => [c.card_id, c.name, c.set_id, c.number]), [
    ['lorcana-crd_mickey_a', 'Mickey Mouse - Brave Little Tailor', '1', '4'],
    ['lorcana-crd_mickey_b', 'Mickey Mouse - Wayward Sorcerer', '1', '4'],
  ], 'two cards fit the row: both are offered, neither is guessed');
  assert.deepStrictEqual(p.unmatched.map(u => [u.name, u.reason]), [['Nobody Here', 'not_found']]);
  assert.strictEqual((await footprint(owner)).copies, 0);

  // Confirmed, with the second Mickey picked.
  const calls = lorcastCalls.length;
  const done = await importAs(owner, { format: 'csv', data, mapping, game: 'lorcana', choices: { ...p.resolved, [mickey.key]: 'lorcana-crd_mickey_b' } });
  assert.strictEqual(done.status, 200, JSON.stringify(done.body));
  assert.strictEqual(done.body.count, 3);
  assert.deepStrictEqual(lorcastCalls.slice(calls), ['number:99 set:1'], 'only the unmatched row is searched again');
  assert.deepStrictEqual(
    (await db.all(`SELECT card_id, printing, game FROM collection WHERE user_id = ? ORDER BY id`, [owner.id])).map(c => [c.card_id, c.printing, c.game]),
    [['lorcana-crd_ariel', 'Holofoil', 'lorcana'], ['lorcana-crd_ariel', 'Holofoil', 'lorcana'], ['lorcana-crd_mickey_b', 'Normal', 'lorcana']]
  );

  // Without a pick the ambiguous row is reported, not guessed at.
  const other = await makeUser('unpicked');
  const unpicked = await importAs(other, { format: 'csv', data, mapping, game: 'lorcana' });
  assert.strictEqual(unpicked.status, 200, JSON.stringify(unpicked.body));
  assert.strictEqual(unpicked.body.count, 2);
  assert.deepStrictEqual(unpicked.body.unresolved.map(u => [u.name, u.reason]).sort(), [['Mickey Mouse', 'ambiguous'], ['Nobody Here', 'not_found']]);

  // A mapping has to fit the file and name the card: its name, or its set and
  // number (a number alone names nothing).
  const incomplete = await importAs(owner, { format: 'csv', data, mapping: { number: 'Nummer' }, preview: true });
  assert.deepStrictEqual([incomplete.status, incomplete.body.code], [400, 'import_mapping_incomplete']);
  const wrong = await importAs(owner, { format: 'csv', data, mapping: { set_code: 'Edition', number: 'Nummer' }, preview: true });
  assert.deepStrictEqual([wrong.status, wrong.body.code, wrong.body.params.column], [400, 'import_mapping_invalid', 'Edition']);
  console.log('PASS: a mapped file, an ambiguous row picked by hand, and one left unpicked');
}

async function testDeckboxSetNames() {
  // Scryfall's set list, as an install keeps it (scryfallApi syncs it).
  for (const [code, name] of [['lea', 'Limited Edition Alpha'], ['c21', 'Commander 2021'], ['cmm', 'Commander Masters']]) {
    await db.run(`INSERT OR REPLACE INTO sets (id, name, game) VALUES (?, ?, 'mtg')`, [`mtg-${code}`, name]);
  }
  const owner = await makeUser('deckbox');
  const calls = scryfallCalls.length;
  const res = await importAs(owner, { format: 'csv', data: fixture('deckbox.csv') });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.strictEqual(res.body.count, 7, JSON.stringify(res.body));
  assert.deepStrictEqual(scryfallCalls.slice(calls), [['c21:263', '1e:161', '1e:232', 'cmm:509'], ['lea:161', 'lea:232']],
    "Deckbox's own code for Alpha is asked again under Scryfall's, found by the set's name");

  const rings = await copiesOf(owner, mtg('c21', '263'));
  assert.deepStrictEqual(rings.map(c => [c.language, c.condition, c.signed, c.altered, c.is_trade, c.tag_names]), [
    ['German', 'Lightly Played', 1, 1, 1, 'EDH|Ramp'], ['German', 'Lightly Played', 1, 1, 1, 'EDH|Ramp'],
    ['German', 'Lightly Played', 1, 1, 0, 'EDH|Ramp'], ['German', 'Lightly Played', 1, 1, 0, 'EDH|Ramp'],
  ]);
  const [bolt] = await copiesOf(owner, mtg('lea', '161'));
  assert.deepStrictEqual([bolt.condition, bolt.printing, bolt.misprint], ['Damaged', 'Holofoil', 1]);
  const [lotus] = await copiesOf(owner, mtg('lea', '232'));
  assert.deepStrictEqual([lotus.proxy, lotus.condition, lotus.purchase_price], [1, 'Near Mint', 0], 'a proxy, valued (and so paid) at nothing');
  const [tutor] = await copiesOf(owner, mtg('cmm', '509'));
  assert.deepStrictEqual([tutor.condition, tutor.is_trade], ['Moderately Played', 1]);

  // The older export names the set only by its name.
  const older = await makeUser('deckbox-old');
  const old = await importAs(older, { format: 'csv', data: fixture('deckbox-old.csv') });
  assert.strictEqual(old.status, 200, JSON.stringify(old.body));
  assert.strictEqual(old.body.count, 3);
  assert.deepStrictEqual((await copiesOf(older, mtg('c21', '263'))).map(c => c.printing), ['Holofoil', 'Holofoil']);
  console.log('PASS: Deckbox exports, its own set codes and set names included');
}

async function testDreamborn() {
  const owner = await makeUser('dreamborn');
  const calls = lorcastCalls.length;
  const preview = await importAs(owner, { format: 'csv', data: fixture('dreamborn.csv').replace(/\r?\n/g, '\r\n'), preview: true });
  assert.strictEqual(preview.status, 200, JSON.stringify(preview.body));
  const s = preview.body.summary;
  assert.strictEqual(preview.body.preset, 'dreamborn');
  assert.deepStrictEqual([s.copies, s.skipped_zero, s.ambiguous_rows, s.unmatched_rows], [3, 2, 1, 1],
    'cards the file lists at 0 are not owned, and skipped quietly');
  assert.deepStrictEqual(s.finishes, { Normal: 2, Holofoil: 1 });
  assert.ok(lorcastCalls.slice(calls).every(q => / set:1$/.test(q)), `Lorcast is asked for set 1, not 001: ${lorcastCalls.slice(calls)}`);
  console.log("PASS: a Dreamborn file, its unowned cards skipped");
}

async function testCertConflicts() {
  const owner = await makeUser('slabs');
  const ring = mtg('c21', '263');
  const tutor = mtg('cmm', '509');
  const bolt = mtg('2xm', '117');
  await db.run(
    `INSERT INTO collection (card_id, user_id, quantity, condition, printing, language, game, grader, grade, cert_number)
     VALUES (?, ?, 1, 'Near Mint', 'Normal', 'English', 'mtg', 'PSA', 10, '111')`,
    [ring, owner.id]
  );
  const rows = [
    { card_id: ring, grader: 'PSA', grade: 10, cert_number: '111' },
    { card_id: tutor, grader: 'psa', grade: '9', cert_number: '222', quantity: 3 },
    { card_id: bolt, grader: 'PSA', grade: 8, cert_number: '222' },
    { card_id: bolt, quantity: 2 },
  ];
  const preview = await importAs(owner, { format: 'json', data: rows, preview: true });
  assert.strictEqual(preview.status, 200, JSON.stringify(preview.body));
  assert.deepStrictEqual(preview.body.cert_conflicts.map(c => [c.row, c.grader, c.cert, c.held_by, c.earlier_row]), [
    [1, 'PSA', '111', 'Sol Ring', null],
    [3, 'PSA', '222', null, 2],
  ], 'each clash is named for its row: one with the collection, one with an earlier row');
  assert.strictEqual(preview.body.summary.copies, 3, 'one slab (a cert is one card, whatever the quantity) and two raw copies');
  assert.strictEqual(preview.body.summary.graded, 1);

  const done = await importAs(owner, { format: 'json', data: rows });
  assert.strictEqual(done.status, 200, JSON.stringify(done.body));
  assert.strictEqual(done.body.count, 3);
  assert.strictEqual(done.body.cert_conflicts.length, 2);
  assert.match(done.body.message, /2 graded cards named a cert number already in your collection \(or earlier in the file\) and were skipped \(PSA 111, PSA 222\)/);
  const slabs = await db.all(`SELECT card_id, grader, grade, cert_number FROM collection WHERE user_id = ? AND cert_number IS NOT NULL ORDER BY id`, [owner.id]);
  assert.deepStrictEqual(slabs.map(c => [c.card_id, c.grader, c.grade, c.cert_number]), [[ring, 'PSA', 10, '111'], [tutor, 'PSA', 9, '222']]);

  const again = await importAs(owner, { format: 'json', data: rows.slice(0, 2) });
  assert.deepStrictEqual([again.status, again.body.code], [409, 'import_certs_owned'], 'a file of slabs already held imports nothing, and says why');
  console.log('PASS: a cert number already held is reported for its row; the rest of the file imports');
}

async function testRefusals() {
  const owner = await makeUser('refusals');
  const data = fixture('moxfield.csv');
  for (const [body, why] of [
    [{ format: 'csv', data, choices: ['x'] }, 'choices must be an object'],
    [{ format: 'csv', data, choices: { 'not a key!': 'mtg-x' } }, 'a choice key is a preview key'],
    [{ format: 'csv', data, preset: 'notanapp' }, 'an unknown preset'],
    [{ format: 'csv', data, game: 'chess' }, 'an unknown game'],
  ]) {
    const res = await importAs(owner, body);
    assert.strictEqual(res.status, 400, `${why}: ${JSON.stringify(res.body)}`);
  }
  // A choice naming a card nobody looked up is not taken: the row is resolved as
  // if nothing had been chosen.
  const key = Object.keys((await importAs(owner, { format: 'csv', data, preview: true })).body.resolved)[0];
  const res = await importAs(owner, { format: 'csv', data, choices: { [key]: 'mtg-never-cached' }, preview: true });
  assert.strictEqual(res.status, 200);
  assert.ok(!Object.values(res.body.resolved).includes('mtg-never-cached'));
  assert.strictEqual((await footprint(owner)).copies, 0);
  console.log('PASS: malformed choices, presets and games are refused; an uncached choice is ignored');
}

async function main() {
  await db.initDb();
  base = await startApp();
  await testMoxfieldPreviewThenImport();
  await testMappingAndAmbiguousRows();
  await testDeckboxSetNames();
  await testDreamborn();
  await testCertConflicts();
  await testRefusals();
  console.log('PASS: importpreview.test.js');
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
