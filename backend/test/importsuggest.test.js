// POST /api/import as the Import page asks it: a preview with `suggest` lists the lines
// that need an answer, what is off about each and the cards it could mean, says what is
// here from an earlier import and which containers the file names; the import that follows
// takes only the cards decided on (`only_choices`), leaves out what is here already
// (`skip_existing`) and puts the copies away (`place`, `make_places`).
//
// The real modules on a temporary database. Scryfall and TCGdex are answered here; any
// other request fails the test.
// Run: `node test/importsuggest.test.js`
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const tmpDb = path.join(os.tmpdir(), `bindarr-importsuggest-${process.pid}.db`);
Object.assign(process.env, { DB_PATH: tmpDb, SCRYFALL_GAP_SCALE: '0', BINDARR_DISABLE_TCGCSV_SYNC: '1', BINDARR_DISABLE_FX_SYNC: '1' });
delete process.env.DEFAULT_ADMIN_PASSWORD;

const axios = require('axios');
const express = require('express');
const db = require('../src/db');
const scryfallApi = require('../src/scryfallApi');
const tcgdexApi = require('../src/tcgdexApi');
const games = require('../src/utils/games');
const { undoBatch } = require('../src/utils/collectionHistory');

axios.defaults.adapter = async (config) => { throw new Error(`Unexpected network request: ${config.url}`); };
const answer = (config, data, status = 200) => ({ data, status, statusText: '', headers: {}, config });

// ---------------------------------------------------------------- the sources

const MAGIC = [
  ['fdn', '79', 'Boltwave', { usd: '3.00', usd_foil: '4.00' }],
  ['fdn', '147', 'Serra Angel', { usd: '0.10', usd_foil: '0.50' }],
  ['fdn', '216', 'Doubling Season', { usd: null, usd_foil: '40.00' }],
  ['fdn', '227', 'Llanowar Elves', { usd: '0.20', usd_foil: '0.60' }],
  ['fdn', '161', 'Omniscience', { usd: '5.00', usd_foil: '6.00' }],
  ['fdn', '140', 'Day of Judgment', { usd: '1.00', usd_foil: '2.00' }],
  ['c21', '263', 'Sol Ring', { usd: '1.50', usd_foil: null }],
  ['lea', '232', 'Black Lotus', { usd: '9000.00', usd_foil: null }],
  ['dmr', '215', 'Fire // Ice', { usd: '0.30', usd_foil: null }],
  ['c21', '190', "Atraxa, Praetors' Voice", { usd: '12.00', usd_foil: null }],
].map(([set, number, name, prices], i) => ({
  id: `aaaaaaaa-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, name, set, set_name: { fdn: 'Foundations', c21: 'Commander 2021', lea: 'Alpha', dmr: 'Dominaria Remastered' }[set],
  collector_number: number, lang: 'en', rarity: 'rare', type_line: 'Instant', prices, image_uris: { normal: `https://img.test/${i}.jpg` },
}));
const mtg = (name) => `mtg-${MAGIC.find(c => c.name === name).id}`;
const asked = [];
let scryfallDown = false;
scryfallApi.client.defaults.adapter = async (config) => {
  if (config.url === '/catalog/card-names') return answer(config, { data: MAGIC.map(c => c.name) });
  if (config.url !== '/cards/collection') throw new Error(`Unexpected Scryfall request: ${config.url}`);
  if (scryfallDown) throw new Error('Scryfall is down');
  const { identifiers } = JSON.parse(config.data);
  asked.push(identifiers.map(i => i.id || [i.name, i.set, i.collector_number].filter(Boolean).join('|')));
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  // As Scryfall does: a card with two names is known by the front one, not by both.
  const find = (i) => MAGIC.find(c => (i.id ? c.id === i.id
    : (!i.set || same(c.set, i.set)) && (i.collector_number ? c.collector_number === String(i.collector_number) : same(c.name.split(' // ')[0], i.name))));
  return answer(config, { object: 'list', data: identifiers.map(find).filter(Boolean), not_found: identifiers.filter(i => !find(i)) });
};

const POKEMON = [
  ['sv03', '125', 'Charizard ex', 'Double rare'], ['sv03', '223', 'Charizard ex', 'Special illustration rare'], ['sv03', '026', 'Charmander', 'Common'],
  ['sv03', '151', 'Pidgeot', 'Holo Rare'], ['sv03', '027', 'Charmeleon', 'Uncommon'], ['swsh7', '215', 'Umbreon VMAX', 'Secret Rare'],
  ['swsh7', '092', 'Machop', 'Common'], ['swsh7', '093', 'Machoke', 'Uncommon'],
  ['swsh7', '010', 'Hisuian Sneasler', 'Common'], ['sv03', '011', 'Hisuian Sneasel', 'Common'],
];
const POKEMON_SETS = [{ id: 'sv03', name: 'Obsidian Flames' }, { id: 'swsh7', name: 'Evolving Skies' }];
let looksUp = 0;
tcgdexApi.client.defaults.adapter = async (config) => {
  const url = decodeURIComponent(config.url);
  const brief = ([set, localId, name]) => ({ id: `${set}-${localId}`, localId, name, image: `https://img.test/${set}-${localId}` });
  if (url === '/en/cards') return answer(config, POKEMON.map(brief));
  if (url === '/en/sets') return answer(config, POKEMON_SETS);
  const set = /^\/en\/sets\/([^/]+)$/.exec(url);
  if (set && POKEMON_SETS.some(s => s.id === set[1])) {
    return answer(config, { ...POKEMON_SETS.find(s => s.id === set[1]), cards: POKEMON.filter(c => c[0] === set[1]).map(brief) });
  }
  const card = /^\/en\/cards\/(.+)$/.exec(url);
  const found = card && POKEMON.find(c => `${c[0]}-${c[1]}` === card[1]);
  if (found) {
    looksUp++;
    const finish = found[3] === 'Common' ? 'normal' : 'holofoil';
    return answer(config, {
      ...brief(found), category: 'Pokemon', rarity: found[3], types: ['Fire'], set: POKEMON_SETS.find(s => s.id === found[0]),
      variants: { normal: finish === 'normal', holo: finish !== 'normal' }, pricing: { tcgplayer: { unit: 'USD', [finish]: { marketPrice: 12 } } },
    });
  }
  const error = new Error(`TCGdex has no ${url}`);
  error.response = { status: 404, data: {}, headers: {} };
  throw error;
};

// ---------------------------------------------------------------- the app

let base;
let server;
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
  app.use('/api', require('../src/routes/storage'));
  return new Promise(resolve => {
    const server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(server));
  });
}
async function call(user, body, url = '/api/import') {
  const res = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-user': String(user.id) }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
const quietly = async (fn) => { const { warn, error } = console; console.warn = console.error = () => {}; try { return await fn(); } finally { Object.assign(console, { warn, error }); } };

async function look(user, file) {
  const { status, body } = await call(user, { ...file, preview: true, suggest: true });
  assert.strictEqual(status, 200, JSON.stringify(body));
  return body;
}
// What the page sends once every line is answered: what was found, what was taken for a
// line that names no set, and `answers` ({ name: the candidate's place in its list }).
function decided(preview, answers = {}) {
  const choices = { ...preview.resolved };
  for (const ask of preview.asks) if (answers[ask.name] != null) choices[ask.key] = ask.candidates[answers[ask.name]].card_id;
  return choices;
}
async function bring(user, file, choices, more = {}) {
  const { status, body } = await call(user, { ...file, choices, only_choices: true, skip_existing: true, ...more });
  assert.strictEqual(status, 200, JSON.stringify(body));
  return body;
}
const lines = (preview) => preview.asks.map(a => [a.name, a.quantity, a.off, a.candidates[0] ? `${a.candidates[0].name} #${a.candidates[0].number}` : null]);
const here = async (user) => (await db.all(
  `SELECT cc.name, c.printing, l.name AS place, cp.idx, c.position / 1000 AS slot FROM collection c JOIN card_cache cc ON cc.id = c.card_id
     LEFT JOIN locations l ON l.id = c.location_id LEFT JOIN compartments cp ON cp.id = c.compartment_id WHERE c.user_id = ? ORDER BY c.id`, [user.id]
)).map(r => [r.name, r.printing, r.place && `${r.place} ${r.idx}.${r.slot}`]);

// ---------------------------------------------------------------- the tests

async function linesThatNeedALook() {
  const user = await makeUser('look');
  const file = { format: 'manabox', game: 'mtg', data: [
    '4 Boltwve',
    '2 Doubling Season (FDN) 216',
    '1 Serra Angel (FDN) 742',
    '2 Llanowar Elves',
    '1 Day of Judgement',
    '1 Sol Ring (XQX) 5',
    '1 Black Lotus (FDN) 9',
    '1 Sol Ring (FDN) 79',
    '1 Zzyzx of Nowhere',
    'Omniscience',
    'Creatures (24)',
    'Sideboard',
    '1 Boltwave (FDN) 79 *F*',
  ].join('\n') };
  const preview = await look(user, file);
  assert.deepStrictEqual(lines(preview), [
    ['Boltwve', 4, 'spelling', 'Boltwave #79'],
    ['Serra Angel', 1, 'number', 'Serra Angel #147'],
    ['Llanowar Elves', 2, 'no_set', 'Llanowar Elves #227'],
    ['Day of Judgement', 1, 'spelling', 'Day of Judgment #140'],
    ['Sol Ring', 1, 'set', 'Sol Ring #263'],
    ['Black Lotus', 1, 'not_in_set', 'Black Lotus #232'],
    ['Sol Ring', 1, 'name', 'Sol Ring #263'],
    ['Zzyzx of Nowhere', 1, 'not_found', null],
    ['Omniscience', 1, 'no_count', 'Omniscience #161'],
  ]);
  const by = (name) => preview.asks.find(a => a.name === name);
  assert.strictEqual(by('Llanowar Elves').taken, mtg('Llanowar Elves'), 'a card named without a set has its usual printing taken for it');
  assert.ok(preview.asks.filter(a => a.name !== 'Llanowar Elves').every(a => a.taken === null), 'nothing else is');
  assert.deepStrictEqual(preview.asks[6].candidates.map(c => c.name), ['Sol Ring', 'Boltwave'], 'and the card that has the number');
  assert.deepStrictEqual(by('Serra Angel').raw, [{ line: '1 Serra Angel (FDN) 742' }]);
  assert.deepStrictEqual([preview.summary.copies, preview.summary.here, preview.ambiguous, preview.unmatched], [5, 0, undefined, undefined]);
  // The list does not say that Doubling Season is a foil; it only comes as one.
  assert.deepStrictEqual(preview.matched.map(m => [m.name, m.quantity, m.printing, m.by_name]), [
    ['Doubling Season', 2, 'Holofoil', false], ['Llanowar Elves', 2, 'Normal', true], ['Boltwave', 1, 'Holofoil', false],
  ]);
  assert.deepStrictEqual(await here(user), [], 'nothing is written');

  asked.length = 0;
  const done = await bring(user, file, decided(preview, { Boltwve: 0, 'Serra Angel': 0, Omniscience: 0 }));
  assert.deepStrictEqual([done.count, done.left_out, done.unresolved, done.already], [11, 5, [], 0]);
  assert.deepStrictEqual(asked, [], 'every card was looked at in the preview');
  const count = (rows) => rows.reduce((n, [name, printing]) => ({ ...n, [`${name}, ${printing}`]: (n[`${name}, ${printing}`] || 0) + 1 }), {});
  assert.deepStrictEqual(count(await here(user)), {
    'Boltwave, Normal': 4, 'Doubling Season, Holofoil': 2, 'Serra Angel, Normal': 1, 'Llanowar Elves, Normal': 2, 'Omniscience, Normal': 1, 'Boltwave, Holofoil': 1,
  });
}

// Names only, as people write them: a card of two names, a comma or the set in brackets.
async function namesAsPeopleWriteThem() {
  const user = await makeUser('writes');
  const file = { format: 'manabox', game: 'mtg', data: '1 Fire // Ice\n1 fire//ice\n2 Atraxa Praetors Voice\n1 Omniscience (Foundations)\n1 Serra Angel Extended Art\n1 The One Ring' };
  const preview = await look(user, file);
  assert.deepStrictEqual(preview.asks.map(a => [a.name, a.quantity, a.off, a.candidates[0]?.name ?? null, !!a.taken]), [
    ['Fire // Ice', 2, 'no_set', 'Fire // Ice', true], // both lines, asked about once
    ['Atraxa Praetors Voice', 2, 'no_set', "Atraxa, Praetors' Voice", true], ['Omniscience (Foundations)', 1, 'no_number', 'Omniscience', true],
    ['Serra Angel Extended Art', 1, 'spelling', 'Serra Angel', false], ['The One Ring', 1, 'not_found', null, false],
  ]);
  assert.deepStrictEqual([preview.summary.copies, preview.summary.by_name, preview.summary.unmatched_copies], [5, 5, 2]);
  assert.deepStrictEqual(preview.matched.map(m => [m.name, m.quantity]), [['Fire // Ice', 2], ["Atraxa, Praetors' Voice", 2], ['Omniscience', 1]]);
  assert.strictEqual((await bring(user, file, decided(preview))).count, 5);
  // The same list again: what was taken for a line is what is here from it.
  const again = await look(user, file);
  assert.strictEqual(again.summary.here, 5);
  assert.deepStrictEqual(again.asks.map(a => a.name), ['Serra Angel Extended Art', 'The One Ring'], 'and is not asked about again');
  // The same cards from another list: each line says how many of its copies are here.
  const more = await look(user, { ...file, data: '3 Omniscience\n1 Llanowar Elves' });
  assert.deepStrictEqual([more.summary.here, more.asks.map(a => [a.name, a.quantity, a.here])], [1, [['Omniscience', 3, 1], ['Llanowar Elves', 1, 0]]]);

  // A card someone wants is asked about like one they have, and says that it is wanted.
  const wants = { format: 'json', game: 'mtg', data: JSON.stringify([
    { game: 'mtg', name: 'Boltwve', quantity: 2, list_type: 'wishlist' }, { game: 'mtg', name: 'Omniscience', quantity: 1, list_type: 'wishlist' }, { game: 'mtg', name: 'Sol Rng', quantity: 1 },
  ]) };
  const wanted = await look(user, wants);
  assert.deepStrictEqual(wanted.asks.map(a => [a.name, a.wishlist]), [['Boltwve', true], ['Sol Rng', false]]);
  assert.deepStrictEqual([wanted.summary.copies, wanted.summary.wishlist], [0, 1], 'any printing of a wanted card will do');
}

// The set a line names without a number, in each way it is written.
async function setsWithoutANumber() {
  const user = await makeUser('sets');
  const preview = await look(user, { format: 'manabox', game: 'mtg', data: '1 Omniscience (FDN)\n1 Boltwave [FDN]\n1 Sol Ring [C21] 263\n1 Sol Ring (Foundations)\n1 Llanowar Elves (C21)' });
  assert.deepStrictEqual(preview.asks.map(a => [a.name, a.set, a.off, a.candidates[0].name, !!a.taken]), [
    ['Omniscience', 'FDN', 'no_number', 'Omniscience', true], ['Boltwave', 'FDN', 'no_number', 'Boltwave', true],
    ['Sol Ring (Foundations)', '', 'not_in_set', 'Sol Ring', false], ['Llanowar Elves', 'C21', 'not_in_set', 'Llanowar Elves', false],
  ]);
  assert.deepStrictEqual(preview.matched.filter(m => !m.by_name).map(m => [m.name, m.set, m.number]), [['Sol Ring', 'c21', '263']]);
}

async function namesAlone() {
  const user = await makeUser('names');
  const file = { format: 'manabox', game: 'mtg', data: '// To sell\nBoltwave\n\nOmniscience\nSideboard\nsol ring' };
  const preview = await look(user, file);
  assert.deepStrictEqual(preview.matched.map(m => [m.row, m.name, m.quantity]), [[2, 'Boltwave', 1], [4, 'Omniscience', 1], [6, 'Sol Ring', 1]]);
  assert.strictEqual((await bring(user, file, decided(preview))).count, 3);
}

async function theSameListAgain() {
  const user = await makeUser('again');
  const first = { format: 'manabox', game: 'mtg', data: '4 Boltwve\n2 Sol Ring (C21) 263\n1 Doubling Season (FDN) 216' };
  const before = await look(user, first);
  const done = await bring(user, first, decided(before, { Boltwve: 0 }));
  assert.strictEqual(done.count, 7);

  // The same list a month later: one more Sol Ring, one new card.
  const second = { ...first, data: '4 Boltwve\n3 Sol Ring (C21) 263\n1 Doubling Season (FDN) 216\n1 Omniscience (FDN) 161' };
  asked.length = 0;
  const preview = await look(user, second);
  assert.deepStrictEqual(preview.asks, [], 'a line answered once is not asked about again');
  assert.deepStrictEqual(asked, [['fdn|161'].map(() => '|fdn|161'.slice(1))], 'only the new card is looked up');
  assert.deepStrictEqual([preview.summary.copies, preview.summary.here], [9, 7]);
  assert.deepStrictEqual(preview.matched.map(m => [m.name, m.quantity, m.here]), [['Boltwave', 4, 4], ['Sol Ring', 3, 2], ['Doubling Season', 1, 1], ['Omniscience', 1, 0]]);

  // A copy changed since is still the one its line is about, one in the trash is gone.
  const [ring] = await db.all(`SELECT id FROM collection WHERE user_id = ? AND card_id = ?`, [user.id, mtg('Sol Ring')]);
  await db.run(`UPDATE collection SET condition = 'Lightly Played', language = 'German' WHERE id = ?`, [ring.id]);
  const [bolt] = await db.all(`SELECT id FROM collection WHERE user_id = ? AND card_id = ?`, [user.id, mtg('Boltwave')]);
  await db.run(`DELETE FROM collection WHERE id = ?`, [bolt.id]);
  assert.strictEqual((await look(user, second)).summary.here, 6);

  const added = await bring(user, second, decided(preview));
  assert.deepStrictEqual([added.count, added.already], [3, 6]);
  // All of it can be brought in again where that is what is wanted.
  assert.strictEqual((await bring(user, second, decided(preview), { skip_existing: false })).count, 9);

  // Another condition is another copy, and an import taken back is not here.
  const worn = await look(user, { format: 'csv', game: 'mtg', data: 'Name,Set code,Collector number,Quantity,Condition\nOmniscience,FDN,161,1,played' });
  assert.deepStrictEqual([worn.summary.copies, worn.summary.here], [1, 0]);
  const other = await makeUser('undone');
  const list = { format: 'manabox', game: 'mtg', data: '2 Sol Ring (C21) 263' };
  const batch = (await bring(other, list, decided(await look(other, list)))).batch_id;
  assert.strictEqual((await look(other, list)).summary.here, 2);
  await undoBatch(other.id, batch);
  assert.strictEqual((await look(other, list)).summary.here, 0);
}

// Copies an older Bindarr imported say less in their history.
async function importsFromBefore() {
  const user = await makeUser('older');
  const list = { format: 'manabox', game: 'mtg', data: '2 Sol Ring (C21) 263\n1 Boltwave (FDN) 79' };
  await bring(user, list, decided(await look(user, list)));
  for (const { id, changes } of await db.all(`SELECT id, changes FROM collection_events WHERE user_id = ?`, [user.id])) {
    const { created, printing, condition, purchase_price } = JSON.parse(changes);
    await db.run(`UPDATE collection_events SET changes = ? WHERE id = ?`, [JSON.stringify({ created, printing, condition, purchase_price }), id]);
  }
  // A copy added by hand was in no list.
  const byHand = (await db.run(`INSERT INTO collection (card_id, user_id, quantity, condition, printing, language) VALUES (?, ?, 1, 'Near Mint', 'Normal', 'English')`, [mtg('Boltwave'), user.id])).lastID;
  await db.run(`INSERT INTO collection_events (user_id, entry_id, card_id, event, changes) VALUES (?, ?, ?, 'added', ?)`,
    [user.id, byHand, mtg('Boltwave'), JSON.stringify({ printing: [null, 'Normal'], condition: [null, 'Near Mint'], purchase_price: [null, 1] })]);
  const preview = await look(user, { ...list, data: '2 Sol Ring (C21) 263\n2 Boltwave (FDN) 79' });
  assert.deepStrictEqual(preview.matched.map(m => m.here), [2, 1]);
}

const CSV = 'Name,Set code,Collector number,Foil,Quantity,Binder Name';
async function whereTheyGo() {
  const user = await makeUser('places');
  const made = await call(user, { name: 'Trade binder', type: 'Binder', compartmentPlan: { count: 1, capacity: 2 } }, '/api/locations');
  const file = { format: 'csv', game: 'mtg', data: `${CSV}\nBoltwave,FDN,79,normal,3,trade  BINDER\nSol Ring,C21,263,,2,Rares\nOmniscience,FDN,161,foil,1,\nSerra Angl,FDN,999,,1,Angel box` };
  const preview = await look(user, file);
  assert.deepStrictEqual(preview.places, [
    { name: 'Trade binder', copies: 3, id: made.body.id }, { name: 'Rares', copies: 2, id: null }, { name: 'Angel box', copies: 1, id: null },
  ]);
  assert.deepStrictEqual(preview.matched.map(m => [m.name, m.printing, m.place]), [['Boltwave', 'Normal', 'trade BINDER'], ['Sol Ring', 'Normal', 'Rares'], ['Omniscience', 'Holofoil', '']]);

  // Only the containers there are: the binder holds two, and what does not fit is not
  // put in another one with room.
  const some = await bring(user, file, decided(preview), { place: 'file' });
  assert.deepStrictEqual([some.count, some.placed, some.full, some.refused, some.places_created], [6, 2, 1, 0, []]);
  assert.deepStrictEqual(await here(user), [
    ['Boltwave', 'Normal', 'Trade binder 1.1'], ['Boltwave', 'Normal', 'Trade binder 1.2'], ['Boltwave', 'Normal', null],
    ['Sol Ring', 'Normal', null], ['Sol Ring', 'Normal', null], ['Omniscience', 'Holofoil', null],
  ]);

  // With new ones made, and taken back out again with everything in them.
  const other = await makeUser('makes');
  const all = await bring(other, file, decided(await look(other, file), { 'Serra Angl': 0 }), { place: 'file', make_places: true });
  assert.deepStrictEqual([all.count, all.placed, all.places_created.map(p => p.name)], [7, 6, ['trade BINDER', 'Rares', 'Angel box']]);
  assert.deepStrictEqual((await db.all(`SELECT name, type, sort_order, game FROM locations WHERE user_id = ? ORDER BY id`, [other.id])).map(Object.values), [
    ['trade BINDER', 'Binder', 'custom', 'mtg'], ['Rares', 'Box', 'custom', 'mtg'], ['Angel box', 'Box', 'custom', 'mtg'],
  ]);
  // One of them has something else in it by then: it stays.
  const [rares] = await db.all(`SELECT l.id, c.id AS row FROM locations l JOIN compartments c ON c.location_id = l.id WHERE l.user_id = ? AND l.name = 'Rares'`, [other.id]);
  await db.run(`INSERT INTO collection (card_id, user_id, quantity, condition, printing, language, location_id, compartment_id, position) VALUES (?, ?, 1, 'Near Mint', 'Normal', 'English', ?, ?, 3000)`,
    [mtg('Omniscience'), other.id, rares.id, rares.row]);
  await undoBatch(other.id, all.batch_id);
  assert.deepStrictEqual((await db.all(`SELECT name FROM locations WHERE user_id = ?`, [other.id])).map(l => l.name), ['Rares']);
  assert.deepStrictEqual(await here(other), [['Omniscience', 'Normal', 'Rares 1.1']]);

  // All in one container of the user's, and none in somebody else's.
  const one = await makeUser('one');
  const box = await call(one, { name: 'Bulk', type: 'Box', game: 'pokemon' }, '/api/locations');
  const refused = await bring(one, file, decided(await look(one, file)), { place: box.body.id });
  assert.deepStrictEqual([refused.count, refused.placed, refused.refused], [6, 0, 6], 'a box for another game takes none of them');
  const theirs = await call(one, { ...file, place: made.body.id });
  assert.deepStrictEqual([theirs.status, theirs.body.code], [400, 'import_place_gone']);
  assert.deepStrictEqual([(await call(one, { ...file, place: 'attic' })).body.code, (await call(one, { ...file, place: { id: 1 } })).body.code], ['import_invalid', 'import_invalid']);
}

// Bindarr's own export says the page and the pocket of each copy.
async function backWhereTheyWere() {
  const owner = await makeUser('exports');
  const binder = await call(owner, { name: 'Rares', type: 'Binder', sort_order: 'custom', compartmentPlan: { count: 3, capacity: 4 } }, '/api/locations');
  const pages = await db.all(`SELECT id FROM compartments WHERE location_id = ? ORDER BY idx`, [binder.body.id]);
  const put = (name, page, slot) => db.run(
    `INSERT INTO collection (card_id, user_id, quantity, condition, printing, language, location_id, compartment_id, position) VALUES (?, ?, 1, 'Near Mint', 'Normal', 'English', ?, ?, ?)`,
    [mtg(name), owner.id, binder.body.id, pages[page - 1].id, slot * 1000]
  );
  await put('Sol Ring', 2, 1);
  await put('Omniscience', 1, 2);
  await put('Boltwave', 1, 1);
  const mover = await makeUser('moves');
  for (const [format, query] of [['csv', 'format=csv'], ['json', 'format=json']]) {
    const data = await (await fetch(`${base}/api/export?${query}`, { headers: { 'x-user': String(owner.id) } })).text();
    const file = { format, data: format === 'csv' ? data : JSON.parse(data) };
    const preview = await look(mover, file);
    assert.deepStrictEqual(preview.places, [{ name: 'Rares', copies: 3, id: null }], format);
    const done = await bring(mover, file, decided(preview), { place: 'file', make_places: true });
    assert.strictEqual(done.placed, 3);
    assert.deepStrictEqual((await here(mover)).map(([name, , place]) => [name, place]).sort((a, b) => a[1].localeCompare(b[1])), [['Boltwave', 'Rares 1.1'], ['Omniscience', 'Rares 1.2'], ['Sol Ring', 'Rares 1.3']], format);
    await undoBatch(mover.id, done.batch_id);
  }
}

async function pokemon() {
  const user = await makeUser('ash');
  const file = { format: 'manabox', game: 'pokemon', data: '1 Charizard ex OBF 125\n4 Charmander OBF 26\n1 Charizard ex OBF 999\n1 Umbreon VMax EVS 95\n2 Pidgot OBF 151\n1 Pikachu XYZ 12\n1 Machop EVS 93' };
  const preview = await look(user, file);
  assert.deepStrictEqual(lines(preview), [
    ['Charizard ex', 1, 'number', 'Charizard ex #125'],
    ['Umbreon VMax', 1, 'number', 'Umbreon VMAX #215'],
    ['Pikachu', 1, 'set', null],
    ['Machop', 1, 'name', 'Machop #092'],
  ]);
  assert.deepStrictEqual(preview.asks[0].candidates.map(c => c.number), ['125', '223'], 'every card of that name in the set');
  // Known from its set's list only until it was looked up whole.
  assert.deepStrictEqual(preview.matched.map(m => [m.name, m.quantity, m.printing]), [['Charizard ex', 1, 'Holofoil'], ['Charmander', 4, 'Normal'], ['Pidgeot', 2, 'Holofoil']]);
  assert.strictEqual(preview.summary.finish_open, 0);
  // A card picked from the list that nobody has looked at: it is fetched by the import.
  const picked = preview.asks[0].candidates[1].card_id;
  assert.strictEqual(await db.get(`SELECT 1 FROM card_cache WHERE id = ? AND supertype IS NOT NULL AND supertype <> ''`, [picked]), undefined);
  looksUp = 0;
  const done = await bring(user, file, { ...decided(preview, { 'Charizard ex': 1 }) });
  assert.deepStrictEqual([done.count, looksUp], [8, 1]);
  const paid = await db.get(`SELECT purchase_price, printing FROM collection WHERE user_id = ? AND card_id = ?`, [user.id, picked]);
  assert.deepStrictEqual([paid.purchase_price, paid.printing], [12, 'Holofoil']);
}

// The nearest name leads, not the newest card, and what follows a name does no harm.
async function pokemonNames() {
  const user = await makeUser('misty');
  const preview = await look(user, { format: 'manabox', game: 'pokemon', data: '1 Hisuin Sneasler\n1 Charizard ex Full Art\n2 Boltwave\n1 Hisuian Sneasel OBF 11' });
  assert.deepStrictEqual(lines(preview), [
    ['Hisuin Sneasler', 1, 'spelling', 'Hisuian Sneasler #010'], ['Charizard ex Full Art', 1, 'spelling', 'Charizard ex #125'], ['Boltwave', 2, 'not_found', null],
  ]);
}

// A game from TCGplayer's catalogue, where a deck list has the card's number alone.
async function cardNumbers() {
  const user = await makeUser('luffy');
  const [category] = games.get('onepiece').tcgplayerCategories;
  await db.run(`UPDATE app_settings SET tcgcsv_data_version = 'v1' WHERE id = 1`);
  const put = (at, rows) => db.run(`INSERT OR REPLACE INTO tcgcsv_cache (path, data_version, results_json) VALUES (?, 'v1', ?)`, [at, JSON.stringify(rows)]);
  await put(`/tcgplayer/${category}/groups`, [{ groupId: 1, name: 'Romance Dawn', abbreviation: 'OP01', publishedOn: '2022-12-02' }]);
  await put(`/tcgplayer/${category}/1/products`, [
    { productId: 11, name: 'Roronoa Zoro (025)', number: 'OP01-025', rarity: 'SR' }, { productId: 12, name: 'Roronoa Zoro (025) (Parallel)', number: 'OP01-025', rarity: 'SR' },
    { productId: 13, name: 'Nami', number: 'OP01-016', rarity: 'R' }, { productId: 14, name: 'Monkey.D.Luffy (003)', number: 'OP01-003', rarity: 'L' },
  ]);
  await put(`/tcgplayer/${category}/1/prices`, [11, 12, 13, 14].map(productId => ({ productId, subTypeName: 'Normal', marketPrice: 2 })));
  await db.run(`INSERT INTO tcgcsv_catalogues (game) VALUES ('onepiece')`);
  const file = { format: 'manabox', game: 'onepiece', data: '1xOP01-003\n4xOP01-025\n4 Nami OP01-016\n1x OP01-099\n1 Roronoa Zorro\n2 Nami (OP01-025)\n1 Roronoa Zoro' };
  const preview = await look(user, file);
  assert.deepStrictEqual(preview.matched.map(m => [m.name, m.quantity, m.by_name]), [
    ['Monkey.D.Luffy (003)', 1, false], ['Roronoa Zoro (025)', 4, true], ['Nami', 4, false],
  ], 'a list that says nothing of a parallel means the plain card');
  const both = ['Roronoa Zoro (025)', 'Roronoa Zoro (025) (Parallel)'];
  assert.deepStrictEqual(preview.asks.map(a => [a.name, a.number, a.quantity, a.off, a.candidates.map(c => c.name), !!a.taken]), [
    ['', 'OP01-025', 4, 'several', both, true], ['', 'OP01-099', 1, 'not_found', [], false],
    ['Roronoa Zorro', '', 1, 'spelling', both, false], ['Nami', 'OP01-025', 2, 'name', ['Nami', ...both], false], ['Roronoa Zoro', '', 1, 'no_set', both, false],
  ]);
  assert.strictEqual((await bring(user, file, decided(preview))).count, 9);
}

// Whatever is sent in the new fields, the answer is a plain one.
async function oddRequests() {
  const file = { format: 'manabox', game: 'mtg', data: '1 Boltwave (FDN) 79' };
  for (const field of ['suggest', 'only_choices', 'skip_existing', 'place', 'make_places']) {
    const user = await makeUser(`odd ${field}`); // 20 imports an hour each
    for (const value of [null, '', 0, -1, 1.5, 'x'.repeat(5000), true, [], [1], {}, { $gt: 0 }]) {
      const { status, body } = await call(user, { ...file, [field]: value, ...(field === 'suggest' ? { preview: true } : {}) });
      assert.ok(status < 429, `${field} ${JSON.stringify(value).slice(0, 40)}: ${status} ${JSON.stringify(body)}`);
    }
  }
  // Nothing was decided on, so there is nothing to bring in; nobody is asked about it.
  asked.length = 0;
  const none = await call(await makeUser('nothing'), { ...file, only_choices: true });
  assert.deepStrictEqual([none.status, none.body.code, asked], [400, 'manabox_no_match', []]);
}

async function aSourceThatIsDown() {
  const user = await makeUser('down');
  scryfallDown = true;
  try {
    const preview = await quietly(() => look(user, { format: 'manabox', game: 'mtg', data: '1 Boltwve\n1 Sol Ring (C21) 263' }));
    // Its printings are here from before, so there is something to offer all the same.
    assert.deepStrictEqual(lines(preview), [['Boltwve', 1, 'failed', 'Boltwave #79'], ['Sol Ring', 1, 'failed', 'Sol Ring #263']]);
  } finally { scryfallDown = false; }
}

async function main() {
  await quietly(() => db.initDb());
  await db.run(`UPDATE app_settings SET pokemon_provider = 'tcgdex' WHERE id = 1`);
  const set = (id, name, date, game, code) => db.run('INSERT INTO sets (id, name, printed_total, total, release_date, game, ptcgo_code) VALUES (?, ?, 200, 230, ?, ?, ?)', [id, name, date, game, code]);
  await set('mtg-fdn', 'Foundations', '2024-11-15', 'mtg', 'fdn');
  await set('mtg-c21', 'Commander 2021', '2021-04-23', 'mtg', 'c21');
  await set('mtg-lea', 'Limited Edition Alpha', '1993-08-05', 'mtg', 'lea');
  await set('sv03', 'Obsidian Flames', '2023/08/11', 'pokemon', 'OBF');
  await set('swsh7', 'Evolving Skies', '2021/08/27', 'pokemon', 'EVS');
  server = await startApp();
  base = `http://127.0.0.1:${server.address().port}`;
  const tests = [
    linesThatNeedALook, namesAsPeopleWriteThem, setsWithoutANumber, namesAlone, theSameListAgain, importsFromBefore, whereTheyGo, backWhereTheyWere,
    pokemon, pokemonNames, cardNumbers, oddRequests, aSourceThatIsDown,
  ];
  for (const test of tests) {
    await test();
    console.log(`  ok: ${test.name}`);
  }
  console.log('PASS: importsuggest.test.js');
}

async function cleanup() {
  if (server) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmpDb + suffix); } catch { /* already gone */ } }
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
