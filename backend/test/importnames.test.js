// A list that names cards without their printings ("1 Sol Ring"), imported into the
// collection (#193).
//
// A Magic name goes to Scryfall's batch lookup by name (or name and set), which
// answers with the printing its own site shows first; the preview counts those
// copies so it can say the printing was chosen for them. Another game's name is
// searched for: one exact match is taken, several are offered to pick from. A text
// list is Magic's unless the request names another game, and a CSV may be mapped
// by its name column alone.
// Offline: Scryfall and Lorcast are answered by axios adapters.
// Run: `node test/importnames.test.js`
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const tmpDb = path.join(os.tmpdir(), `bindarr-importnames-${process.pid}.db`);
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
const lorcastApi = require('../src/lorcastApi');

axios.defaults.adapter = async (config) => { throw new Error(`Unexpected network request: ${config.url}`); };

// A small Scryfall: a name alone answers with the first printing listed here (its
// "usual" one), a name and a set with that set's.
const card = (i, set, number, name, extra = {}) => ({
  id: `bbbbbbbb-0000-4000-8000-${String(i).padStart(12, '0')}`, name, set, set_name: set.toUpperCase(), collector_number: number,
  lang: 'en', rarity: 'rare', prices: { usd: '1.00', usd_foil: '2.00' },
  image_uris: { normal: `https://cards.scryfall.io/normal/${i}.jpg` }, ...extra,
});
const SCRYFALL = [
  card(1, 'c21', '263', 'Sol Ring'),
  card(2, 'lea', '270', 'Sol Ring'),
  card(3, '2xm', '117', 'Lightning Bolt'),
  card(4, 'lea', '161', 'Lightning Bolt'),
  // A double-faced card: no top-level image, its faces carry the names.
  (() => {
    const c = card(5, 'isd', '51', 'Delver of Secrets // Insectile Aberration');
    delete c.image_uris;
    c.card_faces = [
      { name: 'Delver of Secrets', image_uris: { normal: 'https://cards.scryfall.io/normal/5a.jpg' } },
      { name: 'Insectile Aberration', image_uris: { normal: 'https://cards.scryfall.io/normal/5b.jpg' } },
    ];
    return c;
  })(),
];
const idOf = (set, number) => `mtg-${SCRYFALL.find(c => c.set === set && c.collector_number === number).id}`;
const faceNames = (c) => [c.name, ...(c.card_faces || []).map(f => f.name)].map(n => n.toLowerCase());
const scryfallCalls = [];
scryfallApi.client.defaults.adapter = async (config) => {
  if (config.url !== '/cards/collection') throw new Error(`Unexpected Scryfall request: ${config.url}`);
  const { identifiers } = JSON.parse(config.data);
  scryfallCalls.push(identifiers);
  const find = (i) => {
    if (i.id) return SCRYFALL.find(c => c.id === i.id);
    if (i.collector_number) return SCRYFALL.find(c => c.set === String(i.set).toLowerCase() && c.collector_number === i.collector_number);
    const named = SCRYFALL.filter(c => faceNames(c).includes(String(i.name).toLowerCase()));
    return i.set ? named.find(c => c.set === String(i.set).toLowerCase()) : named[0];
  };
  return {
    data: { object: 'list', data: identifiers.map(find).filter(Boolean), not_found: identifiers.filter(i => !find(i)) },
    status: 200, statusText: 'OK', headers: {}, config,
  };
};

// Lorcast: Ariel has one printing, Mickey Mouse - Brave Little Tailor two (an
// enchanted one beside it), and a search for "Elsa" finds two different Elsas.
const lorcast = (id, name, version, set, number) => ({
  id, name, version, collector_number: number, rarity: 'Rare', set: { code: set, name: `Set ${set}` },
  prices: { usd: '0.40', usd_foil: '1.20' }, image_uris: { digital: { normal: `https://cards.lorcast.io/${id}.avif` } },
});
const LORCAST = [
  lorcast('crd_ariel', 'Ariel', 'On Human Legs', '1', '1'),
  lorcast('crd_mickey_1', 'Mickey Mouse', 'Brave Little Tailor', '1', '115'),
  lorcast('crd_mickey_2', 'Mickey Mouse', 'Brave Little Tailor', '1', '210'),
  lorcast('crd_elsa_a', 'Elsa', 'Snow Queen', '1', '41'),
  lorcast('crd_elsa_b', 'Elsa', 'Spirit of Winter', '1', '42'),
];
lorcastApi.client.defaults.adapter = async (config) => {
  const q = String((config.params && config.params.q) || '').toLowerCase();
  const words = q.split(/\s+/).filter(w => w && !w.includes(':'));
  const results = LORCAST.filter(c => words.every(w => `${c.name} ${c.version}`.toLowerCase().includes(w)));
  return { data: { results }, status: 200, statusText: 'OK', headers: {}, config };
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

async function importAs(user, body) {
  const res = await fetch(`${base}/api/import`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-user': String(user.id) }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const copies = (user) => db.all(`SELECT card_id, printing, quantity FROM collection WHERE user_id = ? ORDER BY id`, [user.id]);

async function testMagicNamesTakeTheUsualPrinting() {
  const owner = await makeUser('names');
  const data = [
    'Commander',
    '1 Sol Ring',
    '4 Lightning Bolt (LEA)',
    '1 Delver of Secrets',
    '2 Sol Ring *F*',
    '1 Not A Real Card',
    '1 Lightning Bolt (2XM) 117',
    '',
  ].join('\n');
  scryfallCalls.length = 0;
  const preview = await importAs(owner, { format: 'manabox', data, preview: true });
  assert.strictEqual(preview.status, 200, JSON.stringify(preview.body));
  const p = preview.body;
  assert.deepStrictEqual([p.kind, p.game], ['text', 'mtg']);
  assert.deepStrictEqual(await copies(owner), [], 'a preview writes nothing');

  const s = p.summary;
  assert.strictEqual(s.copies, 9, '1 + 4 + 1 + 2 by name, 1 by its printing');
  assert.strictEqual(s.by_name, 8, 'every copy named without a number had its printing chosen');
  assert.deepStrictEqual(p.unmatched.map(u => [u.row, u.name, u.reason]), [[6, 'Not A Real Card', 'not_found']]);
  const asked = scryfallCalls.flat();
  assert.ok(asked.some(i => i.name === 'Sol Ring' && !i.set), 'a name alone is asked by name');
  assert.ok(asked.some(i => i.name === 'Lightning Bolt' && i.set === 'lea'), 'a name with a set is asked within that set');
  assert.ok(asked.some(i => i.set === '2xm' && i.collector_number === '117'), 'a printing is still asked by set and number');

  const byName = Object.fromEntries(p.matched.map(m => [`${m.name}|${m.printing}`, m.card_id]));
  assert.strictEqual(byName['Sol Ring|Normal'], idOf('c21', '263'), "Scryfall's usual printing");
  assert.strictEqual(byName['Sol Ring|Holofoil'], idOf('c21', '263'), '*F* keeps its finish');
  assert.strictEqual(p.matched.find(m => m.row === 3).card_id, idOf('lea', '161'), 'a name with a set takes that set');
  assert.strictEqual(p.matched.find(m => m.row === 7).card_id, idOf('2xm', '117'));
  assert.strictEqual(p.matched.find(m => m.row === 4).card_id, idOf('isd', '51'), 'a double-faced card by its front face');

  const done = await importAs(owner, { format: 'manabox', data, choices: p.resolved });
  assert.strictEqual(done.status, 200, JSON.stringify(done.body));
  assert.strictEqual(done.body.count, 9);
  const rows = await copies(owner);
  assert.strictEqual(rows.length, 9, 'one row per copy');
  assert.strictEqual(rows.filter(r => r.card_id === idOf('lea', '161')).length, 4);
  assert.strictEqual(rows.filter(r => r.card_id === idOf('c21', '263') && r.printing === 'Holofoil').length, 2);
  console.log('PASS: Magic names take the usual printing, a name with a set that set\'s, and the preview counts them');
}

async function testSectionsOfANameList() {
  const owner = await makeUser('sections');
  // MTG Arena lists a companion under Companion and again in the Sideboard: one card.
  const data = 'Companion\n1 Sol Ring\n\nDeck\n4 Lightning Bolt\n\nSideboard\n1 Sol Ring\nSB: 2 Lightning Bolt (LEA)\n';
  const preview = await importAs(owner, { format: 'manabox', data, preview: true });
  assert.strictEqual(preview.status, 200, JSON.stringify(preview.body));
  const s = preview.body.summary;
  assert.strictEqual(s.copies, 7, 'the companion once, the deck, the sideboard and its SB: line');
  assert.strictEqual(s.by_name, 7);
  console.log('PASS: a name list keeps its sections: a sideboard counts, an SB: line counts, a companion counts once');
}

async function testBothFacesNamed() {
  const owner = await makeUser('faces');
  const preview = await importAs(owner, { format: 'manabox', data: '1 Delver of Secrets // Insectile Aberration', preview: true });
  assert.strictEqual(preview.status, 200, JSON.stringify(preview.body));
  assert.strictEqual(preview.body.matched[0].card_id, idOf('isd', '51'));
  console.log('PASS: a double-faced card named by both faces');
}

async function testAnotherGamesList() {
  const owner = await makeUser('lorcana');
  const data = '2 Ariel - On Human Legs\n1 Mickey Mouse - Brave Little Tailor\n1 Elsa\n1 Nobody At All\n';
  const preview = await importAs(owner, { format: 'manabox', data, game: 'lorcana', preview: true });
  assert.strictEqual(preview.status, 200, JSON.stringify(preview.body));
  const p = preview.body;
  assert.strictEqual(p.game, 'lorcana');
  assert.deepStrictEqual(p.matched.map(m => [m.name, m.card_id, m.quantity]), [['Ariel - On Human Legs', 'lorcana-crd_ariel', 2]],
    'one printing with exactly that name is taken');
  assert.strictEqual(p.summary.by_name, 2);
  const groups = Object.fromEntries(p.ambiguous.map(g => [g.name, g.candidates.map(c => c.card_id).sort()]));
  assert.deepStrictEqual(groups['Mickey Mouse - Brave Little Tailor'], ['lorcana-crd_mickey_1', 'lorcana-crd_mickey_2'], 'two printings of one name: pick one');
  assert.deepStrictEqual(groups.Elsa, ['lorcana-crd_elsa_a', 'lorcana-crd_elsa_b'], 'a looser match is offered, never taken');
  assert.deepStrictEqual(p.unmatched.map(u => [u.name, u.reason]), [['Nobody At All', 'not_found']]);

  const mickey = p.ambiguous.find(g => g.name.startsWith('Mickey'));
  const done = await importAs(owner, {
    format: 'manabox', data, game: 'lorcana', choices: { ...p.resolved, [mickey.key]: 'lorcana-crd_mickey_2' },
  });
  assert.strictEqual(done.status, 200, JSON.stringify(done.body));
  assert.deepStrictEqual((await copies(owner)).map(r => r.card_id).sort(), ['lorcana-crd_ariel', 'lorcana-crd_ariel', 'lorcana-crd_mickey_2']);
  console.log("PASS: another game's list: an exact name is taken, several are offered, and the pick is imported");
}

async function testUnknownListGameRefused() {
  const owner = await makeUser('nogame');
  const res = await importAs(owner, { format: 'manabox', data: '1 Sol Ring', game: 'chess', preview: true });
  assert.strictEqual(res.status, 400);
  console.log('PASS: an unknown game for a list is refused');
}

async function testCsvMappedByNameAlone() {
  const owner = await makeUser('csvnames');
  const data = 'Card,Count\nSol Ring,2\nLightning Bolt,1\n';
  const res = await importAs(owner, { format: 'csv', data, mapping: { name: 'Card', quantity: 'Count' }, game: 'mtg', preview: true });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.strictEqual(res.body.summary.copies, 3);
  assert.strictEqual(res.body.summary.by_name, 3);
  const none = await importAs(owner, { format: 'csv', data, mapping: { quantity: 'Count' }, game: 'mtg', preview: true });
  assert.strictEqual(none.status, 400);
  assert.strictEqual(none.body.code, 'import_mapping_incomplete');
  console.log('PASS: a CSV mapped by its name column alone');
}

async function main() {
  await db.initDb();
  base = await startApp();
  await testMagicNamesTakeTheUsualPrinting();
  await testSectionsOfANameList();
  await testBothFacesNamed();
  await testAnotherGamesList();
  await testUnknownListGameRefused();
  await testCsvMappedByNameAlone();
  console.log('PASS: importnames.test.js');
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
