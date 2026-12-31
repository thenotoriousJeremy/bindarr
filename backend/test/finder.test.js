// The search box's server side (src/finder/): what a typed line finds in the user's own
// cards and in the whole game, how the card lists behind it are fetched and kept, and
// which questions go out to a card source.
//
// The real modules on a temporary database. The two sources used (TCGdex's card list,
// Scryfall) are answered here, and any other request fails the test. Plain node + assert.
const path = require('path');
const os = require('os');
const fs = require('fs');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-finder-${process.pid}.db`);
Object.assign(process.env, { DB_PATH: tmpDb, BINDARR_DISABLE_TCGCSV_SYNC: '1', BINDARR_DISABLE_FX_SYNC: '1' });

// ---------------------------------------------------------------- the sources

const brief = (id, localId, name) => ({ id, localId, name, image: `https://img.test/${id}` });
let tcgdexCards = [
  brief('base1-4', '4', 'Charizard'), brief('base1-58', '58', 'Pikachu'), brief('base1-15', '15', 'Venusaur'),
  brief('sv03.5-006', '006', 'Charizard ex'), brief('sv03.5-183', '183', 'Charizard ex'), brief('sv03.5-199', '199', 'Charizard ex'),
  brief('sv03.5-151', '151', 'Mew ex'), brief('sv03.5-150', '150', 'Mewtwo'), brief('sv03.5-025', '025', 'Pikachu'),
  brief('sv03-125', '125', 'Charizard ex'), brief('sv03-151', '151', 'Pidgeot'), brief('swsh7-215', '215', 'Umbreon VMAX'),
  brief('swsh7-095', '095', 'Umbreon VMAX'), brief('sv01-191', '191', 'Rare Candy'),
  brief('A1-036', '036', 'Charizard ex'), brief('P-A-001', '001', 'Potion'), // TCG Pocket: no card to own
];
const jaCards = [brief('SV2a-006', '006', 'リザードンex'), brief('SV2a-025', '025', 'ピカチュウ'), brief('M2a-059', '059', 'ナンジャモのタイカイデン')];
const jaSets = [{ id: 'SV2a', name: 'ポケモンカード151', cardCount: { official: 165, total: 210 } }, { id: 'M2a', name: 'MEGAドリームex', cardCount: { official: 193, total: 250 } }];
const magic = (id, name, set, number, usd, extra = {}) => ({
  id, name, set, set_name: `Set ${set}`, collector_number: number, rarity: 'common', lang: 'en', type_line: 'Instant',
  colors: ['R'], color_identity: ['R'], cmc: 1, prices: { usd: usd == null ? null : String(usd), usd_foil: null },
  image_uris: { normal: `https://img.test/${id}` }, finishes: ['nonfoil'], ...extra,
});
// Two faces with a picture each: such a card is kept by the name of its front.
const DELVER = magic('delver', 'Delver of Secrets // Insectile Aberration', 'isd', '51', 1, {
  type_line: 'Creature — Human Wizard // Creature — Human Insect', colors: ['U'], image_uris: undefined, card_faces: ['Delver of Secrets', 'Insectile Aberration'].map(name => ({ name, image_uris: { normal: `https://img.test/${name}` } })),
});
const BOLTS = [magic('b1', 'Lightning Bolt', 'm10', '146', 2), magic('b2', 'Lightning Bolt', 'm11', '149', 1.5), magic('b3', 'Lightning Bolt', 'lea', '161', 400)];

const axios = require('axios');
const requests = [];
let down = false;
let gate = null; // a promise the card list waits for
axios.Axios.prototype.request = async function (config) {
  const url = `${(config && config.baseURL) || this.defaults.baseURL || ''}${(config && config.url) || ''}`;
  requests.push(decodeURIComponent(url).replace(/\+/g, ' '));
  const reply = (data) => ({ status: 200, data, headers: {}, config });
  const fail = (status) => { const e = new Error(`status ${status}`); e.response = { status, data: {}, headers: {} }; throw e; };
  if (down) fail(503);
  if (/tcgdex\.net\/v2\/en\/cards$/.test(url)) { await gate; return reply(tcgdexCards); }
  if (/tcgdex\.net\/v2\/ja\/cards$/.test(url)) return reply(jaCards);
  if (/tcgdex\.net\/v2\/ja\/sets$/.test(url)) return reply(jaSets);
  const one = /tcgdex\.net\/v2\/en\/cards\/(.+)$/.exec(url);
  if (one) {
    const b = tcgdexCards.find(c => c.id === decodeURIComponent(one[1]));
    return b ? reply({ ...b, category: 'Pokemon', rarity: 'Double rare', types: ['Fire'], set: { id: b.id.replace(/-[^-]*$/, ''), name: '151' }, pricing: { tcgplayer: { holofoil: { marketPrice: 12 } } } }) : fail(404);
  }
  if (/catalog\/card-names$/.test(url)) {
    return reply({ data: ['Bolt Bend', 'Boltwave', 'Lightning Bolt', 'A-Lightning Bolt', 'Sol Ring', 'Sol Ring // Sol Ring', 'Fire // Ice', DELVER.name, 'Bind', 'Bind // Loose'] });
  }
  if (/\/cards\/collection$/.test(url)) {
    return reply({ not_found: [], data: config.data.identifiers.map(({ name }, i) => (name === 'Delver of Secrets' ? DELVER : magic(`c-${name}`, name, 'one', String(i + 1), 0.5))) });
  }
  const search = /\/cards\/search\?(.*)$/.exec(url);
  if (search || /\/cards\/search$/.test(url)) {
    const q = search ? new URLSearchParams(search[1]).get('q') : config.params.q;
    if (/\([^)]*\b(order|direction|unique):/.test(q)) return fail(400); // as Scryfall does
    if (q.includes(`!"${DELVER.name}"`)) return reply({ total_cards: 1, has_more: false, data: [DELVER] });
    if (q.includes('!"Lightning Bolt"')) return reply({ total_cards: 3, has_more: false, data: BOLTS });
    if (q.includes('set:m10') || q.includes('border:white')) return reply({ total_cards: 1, has_more: false, data: BOLTS.slice(0, 1) });
    if (q.includes('f:modern')) return reply({ total_cards: 2, has_more: false, data: [BOLTS[1], magic('c-Bolt Bend', 'Bolt Bend', 'one', '1', 0.5)] });
    if (q.includes('order:power')) return reply({ total_cards: 2, has_more: false, data: [magic('c-Boltwave', 'Boltwave', 'one', '2', 0.5), BOLTS[1]] });
    if (q.includes('otag:removal')) return reply({ total_cards: 900, has_more: false, data: BOLTS.slice(1, 2) });
    return fail(404);
  }
  throw new Error(`a request nobody answers: ${url}`);
};

const db = require('../src/db');
const library = require('../src/finder/library');
const lists = require('../src/finder/lists');
const lookup = require('../src/finder/lookup');
const setSizes = require('../src/finder/setSizes');
const finder = require('../src/finder/answer');
const { cacheNormalizedCards } = require('../src/utils/cardCache');

const quietly = async (fn) => { const { warn, error } = console; console.warn = console.error = () => {}; try { return await fn(); } finally { Object.assign(console, { warn, error }); } };
const names = (rows) => rows.map(r => `${r.card.name} ${r.card.number}`);

async function main() {
  await db.initDb();
  const addUser = async (name) => db.get('SELECT * FROM users WHERE id = ?', [(await db.run(
    `INSERT INTO users (username, password_hash, role, share_token) VALUES (?, 'x', 'member', ?)`, [name, name]
  )).lastID]);
  const alice = await addUser('alice');
  const bob = await addUser('bob');

  const set = (id, name, printed, total, date, game = 'pokemon', code = null, series = '') => db.run(
    'INSERT INTO sets (id, name, printed_total, total, release_date, game, ptcgo_code, series) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, name, printed, total, date, game, code, series]
  );
  await set('base1', 'Base Set', 102, 102, '1999-01-09');
  await set('swsh7', 'Evolving Skies', 203, 237, '2021-08-27');
  await set('sv01', 'Scarlet & Violet', 198, 258, '2023-03-31');
  await set('sv03', 'Obsidian Flames', 197, 230, '2023-08-11');
  await set('sv03.5', '151', 165, 207, '2023-09-22');
  await set('mtg-m10', 'Magic 2010', 249, 249, '2009-07-17', 'mtg', 'm10', 'core');
  await set('mtg-tm10', 'Magic 2010 Tokens', 8, 8, '2009-07-17', 'mtg', 'tm10', 'token');

  // Four cards somebody has looked at, in full.
  const full = (id, name, set_id, set_name, number, price, extra = {}) => ({
    id: `tcgdex-en-${id}`, name, set_id, set_name, number, supertype: 'Pokémon', types: ['Fire'], rarity: 'Double rare', image_url: `https://img.test/${id}`,
    price_trend: price, price_holofoil: price, price_currency: 'USD', language: 'English', ...extra,
  });
  await cacheNormalizedCards([
    full('sv03.5-006', 'Charizard ex', 'sv03.5', '151', '006', 30), full('base1-4', 'Charizard', 'base1', 'Base Set', '4', 300, { rarity: 'Rare Holo' }),
    full('base1-58', 'Pikachu', 'base1', 'Base Set', '58', 4, { types: ['Lightning'], rarity: 'Common', price_currency: 'EUR' }),
    full('swsh7-215', 'Umbreon VMAX', 'swsh7', 'Evolving Skies', '215', 900, { types: ['Darkness'], rarity: 'Secret Rare' }),
  ], 'pokemon');

  // Alice's cards; Bob has the same Pikachu nine times.
  const binder = (await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Kanto binder', 'Binder', ?)`, [alice.id])).lastID;
  const page = (await db.run('INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, 9)', [binder])).lastID;
  const copy = async (user, id, quantity, more = {}) => {
    const row = { user_id: user.id, card_id: `tcgdex-en-${id}`, quantity, condition: 'Near Mint', printing: 'Holofoil', language: 'English', game: 'pokemon', ...more };
    return (await db.run(`INSERT INTO collection (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row))).lastID;
  };
  const inBinder = await copy(alice, 'sv03.5-006', 2, { location_id: binder, compartment_id: page, position: 6000 });
  const played = await copy(alice, 'sv03.5-006', 1, { condition: 'Lightly Played', is_trade: 1 });
  await copy(alice, 'base1-4', 1, { grader: 'PSA', grade: '8', cert_number: '123' });
  const pika = await copy(alice, 'base1-58', 1, { printing: 'Normal', favorite: 1 });
  await copy(bob, 'base1-58', 9, { printing: 'Normal' });
  const tag = (await db.run(`INSERT INTO tags (user_id, name) VALUES (?, 'grail')`, [alice.id])).lastID;
  await db.run('INSERT INTO collection_tags (collection_id, tag_id) VALUES (?, ?)', [pika, tag]);
  await db.run(`INSERT INTO decks (user_id, name, game) VALUES (?, 'Charizard fire', 'pokemon'), (?, 'Charizard of Bob', 'pokemon')`, [alice.id, bob.id]);
  await db.run(`INSERT INTO fx_rates (rate_date, currency, rate) VALUES ('2026-12-01', 'USD', 1.25)`);
  const wishlist = (await db.run(`INSERT INTO card_lists (user_id, name, kind) VALUES (?, 'Wishlist', 'wishlist')`, [alice.id])).lastID;
  await db.run('INSERT INTO card_list_items (list_id, card_id) VALUES (?, ?)', [wishlist, 'tcgdex-en-swsh7-215']);

  const ask = (q, more = {}) => finder.find({ user: alice, game: 'pokemon', q, lang: 'en', ...more });

  // --- 1. The whole card list, fetched in the background --------------------------
  let arrive;
  gate = new Promise(resolve => { arrive = resolve; });
  let r = await ask('charizard');
  assert.strictEqual(r.list.state, 'loading', 'the first search starts the list and does not wait for it');
  assert.strictEqual(r.cards.total, 2, 'what is here is answered meanwhile');
  assert.strictEqual(r.have.copies, 4);
  arrive();
  await lists.settled();
  r = await ask('charizard');
  assert.strictEqual(r.list.state, 'ready');
  assert.strictEqual(r.list.cards, 14, 'every card of the list, without TCG Pocket');
  assert.strictEqual(r.cards.total, 5);
  assert.strictEqual(requests.filter(u => /en\/cards$/.test(u)).length, 1, 'one request for the list');
  assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM card_cache')).n, 4, 'the list stays out of card_cache');

  // --- 2. The user's own first, then the rest --------------------------------------
  assert.deepStrictEqual(r.have.rows.map(x => [x.card.id, x.qty, x.condition, x.grader || '', x.finish]), [
    ['tcgdex-en-base1-4', 1, 'Near Mint', 'PSA', 'Holofoil'],
    ['tcgdex-en-sv03.5-006', 2, 'Near Mint', '', 'Holofoil'],
    ['tcgdex-en-sv03.5-006', 1, 'Lightly Played', '', 'Holofoil'],
  ]);
  assert.deepStrictEqual(names(r.cards.rows), ['Charizard ex 183', 'Charizard ex 199', 'Charizard ex 125'], 'without the ones above, newest set first');
  const held = r.have.rows[1];
  assert.deepStrictEqual(held.entries, [inBinder]);
  assert.deepStrictEqual([held.place.name, held.place.page.idx, held.place.slot, held.place.binder], ['Kanto binder', 1, 6, true]);
  assert.strictEqual(r.have.rows[2].place, null);
  assert.strictEqual(r.cards.rows[0].card.set_name, '151', 'a card only the list has gets its set from the set list');
  assert.strictEqual(r.cards.rows[0].card.incomplete, true);
  assert.deepStrictEqual([r.cards.rows[0].have, r.cards.rows[0].entries], [0, undefined]);
  assert.deepStrictEqual(r.decks.map(d => d.name), ['Charizard fire'], "a deck by name, never someone else's");
  assert.deepStrictEqual(r.hints.map(h => h.line), ['charizard ex']);

  assert.strictEqual((await ask('pikachu')).have.copies, 1);
  assert.strictEqual((await finder.find({ user: bob, game: 'pokemon', q: 'pikachu', lang: 'en' })).have.copies, 9);
  assert.strictEqual((await finder.find({ user: bob, game: 'pokemon', q: 'kanto', lang: 'en' })).places.length, 0, "nobody finds someone else's box");

  // --- 3. Filters in the line --------------------------------------------------------
  r = await ask('charizard 151 holo');
  assert.deepStrictEqual(r.chips.map(c => [c.k, c.val]), [['set', '151'], ['fin', 'Holofoil']]);
  assert.strictEqual(r.cards.total, 3);
  assert.strictEqual(r.have.copies, 3);
  assert.deepStrictEqual(r.hints, [], 'nothing to complete once the line says more than a name');
  assert.deepStrictEqual((await ask('charizard ex 151')).also, [], 'no Charizard has the number 151');
  assert.deepStrictEqual((await ask('mew 151')).also.map(a => a.text), ['mew #151']);
  r = await ask('charizard lp');
  assert.deepStrictEqual([r.have.copies, r.cards.total], [1, 5], 'a condition is about your copies; every card can still be added in it');
  r = await ask('charizard in kanto');
  assert.deepStrictEqual([r.have.copies, r.cards.total, r.places.map(p => [p.name, p.cards, p.room])], [2, 0, [['Kanto binder', 2, 9]]]);
  r = await ask('kanto');
  assert.deepStrictEqual([r.have.copies, r.chips[0].k, r.places.length], [2, 'loc', 1], 'a box by its name alone');
  assert.strictEqual((await ask('is:trade')).have.copies, 1);
  assert.strictEqual((await ask('tag:grail')).have.rows[0].card.name, 'Pikachu');
  assert.strictEqual((await ask('psa 8')).have.rows[0].card.name, 'Charizard');
  assert.strictEqual((await ask('psa 9')).have.copies, 0);
  assert.strictEqual((await ask('favorites')).have.rows[0].card.name, 'Pikachu');
  r = await ask('charizard missing');
  assert.deepStrictEqual([r.have.copies, names(r.cards.rows)], [0, ['Charizard ex 183', 'Charizard ex 199', 'Charizard ex 125']]);
  r = await ask('wanted');
  assert.deepStrictEqual([names(r.cards.rows), r.cards.rows[0].want], [['Umbreon VMAX 215'], wishlist]);
  assert.deepStrictEqual(names((await ask('umbreon 215/203')).cards.rows), ['Umbreon VMAX 215']);
  assert.deepStrictEqual(names((await ask('umbreon 21')).cards.rows), ['Umbreon VMAX 215'], 'a number still being typed');
  assert.deepStrictEqual(names((await ask('fire over $100')).have.rows), ['Charizard 4'], 'a kind and a price, on what the copies are worth');
  r = await ask('fire over $100', { currency: 'EUR' });
  assert.deepStrictEqual(names(r.have.rows), ['Charizard 4'], '300 dollars are 240 euros');
  assert.strictEqual((await ask('charizard over 250', { currency: 'EUR' })).cards.total, 0);
  assert.strictEqual((await ask('charizard over 250', { currency: 'USD' })).cards.total, 1);
  assert.strictEqual((await ask('pikachu over 4.5', { currency: 'USD' })).cards.total, 1, '4 euros are 5 dollars');
  r = await ask('qty>=2');
  assert.deepStrictEqual([r.have.copies, r.cards.total], [2, 0], 'a filter about copies finds copies');
  r = await ask('charizard price>abc');
  assert.deepStrictEqual([r.bad.map(b => b.code), r.cards.total], [['invalidPrice'], 5], 'the rest of the line still counts');
  r = await ask('charizard -t:fire o:');
  assert.ok(r.cards.total >= 0);

  // --- 4. Names before filters, mistakes, and nothing at all ----------------------------
  assert.deepStrictEqual(names((await ask('rare candy')).cards.rows), ['Rare Candy 191']);
  r = await ask('151');
  assert.deepStrictEqual([r.sets.map(s => [s.name, s.have, s.total]), r.cards.total], [[['151', 1, 207]], 6]);
  assert.deepStrictEqual(names((await ask('obf 125')).cards.rows), ['Charizard ex 125'], 'the code printed in the corner of the card');
  assert.strictEqual((await ask('obf')).sets[0].code, 'obf');
  r = await ask('#151');
  assert.deepStrictEqual([r.sets, names(r.cards.rows)], [[], ['Mew ex 151', 'Pidgeot 151']]);
  r = await ask('charzard');
  assert.deepStrictEqual([r.fix.from, r.fix.to, r.cards.total], ['charzard', 'charizard', 5]);
  assert.strictEqual((await ask('charzard 151')).fix.line, 'charizard 151');
  r = await ask('zzzzzz');
  assert.deepStrictEqual([r.fix, r.cards.total, r.have.copies, r.asking], [null, 0, 0, null]);
  r = await ask('obsid');
  assert.deepStrictEqual([r.sets.map(s => s.name), r.cards.total], [['Obsidian Flames'], 2], 'the start of a set name');

  // --- 5. Nothing typed yet ------------------------------------------------------------
  r = await finder.find({ user: alice, game: 'pokemon', q: '  ', lang: 'en', recent: ['tcgdex-en-sv03.5-006', 'gone', 'tcgdex-en-sv03-125'] });
  assert.deepStrictEqual(r.sets.map(s => [s.name, s.have]), [['151', 1], ['Obsidian Flames', 0], ['Scarlet & Violet', 0]]);
  assert.deepStrictEqual(r.recent.map(x => [x.card.name, x.have, x.copy && x.copy.place && x.copy.place.name]), [['Charizard ex', 3, 'Kanto binder'], ['Charizard ex', 0, null]]);

  // --- 6. A copy added a moment ago is there at once --------------------------------------
  const damaged = await copy(alice, 'sv03.5-006', 1, { condition: 'Damaged' });
  assert.strictEqual((await ask('charizard')).have.copies, 5);

  // --- 7. Details of the cards on screen, asked for once ----------------------------------
  r = await ask('mew 151');
  assert.strictEqual(r.asking, 'open');
  assert.deepStrictEqual(names(r.cards.rows), ['Mew ex 151', 'Mewtwo 150']);
  const before = requests.length;
  assert.strictEqual((await ask('mew 151', { deep: true })).asking, 'running');
  await lookup.settled();
  r = await ask('mew 151', { deep: true });
  assert.strictEqual(r.asking, null);
  assert.deepStrictEqual([r.cards.rows[0].card.price_trend, r.cards.rows[0].card.rarity, r.cards.rows[0].card.incomplete], [12, 'Double rare', undefined]);
  assert.strictEqual(requests.length - before, 2, 'one request a card, and none the second time');

  // --- 8. Another language: its own list, found by the English name too ----------------------
  r = await finder.find({ user: alice, game: 'pokemon', q: 'charizard', lang: 'ja' });
  await lists.settled();
  r = await finder.find({ user: alice, game: 'pokemon', q: 'charizard', lang: 'ja' });
  assert.deepStrictEqual(names(r.cards.rows), ['リザードンex 006']);
  assert.strictEqual(r.have.copies, 5, 'and what you have in any language');
  assert.deepStrictEqual(names((await ask('リザードン')).cards.rows), ['リザードンex 006'], 'its own script finds it whatever language is set');
  assert.strictEqual((await ask('charizard')).cards.total, 5, 'and stays out of an English search');

  // A number as it is printed, whose size belongs to a Japanese set.
  await setSizes.settled();
  await set('sv02', 'Paldea Evolved', 193, 279, '2023-06-09');
  const arctibax = (code, language) => ({ ...full('sv02-059', 'Arctibax', 'sv02', 'Paldea Evolved', '059', 1), id: `tcgdex-${code}-sv02-059`, language });
  const m2a = (product, name) => full('x', name, 'tcgp-ja-m2a', 'M2a: High Class Pack: MEGA Dream ex', '59', 2, { id: `tcgplayer-${product}`, language: 'Japanese' });
  await cacheNormalizedCards([
    arctibax('en', 'English'), arctibax('es', 'Spanish'), m2a(665730, "Iono's Kilowattrel"),
    { ...arctibax('xx', 'Phyrexian'), set_id: 'odd', set_name: 'Odd', id: 'tcgdex-en-odd-059' },
    full('x', "Iono's Kilowattrel", 'M2a', 'M2a: High Class Pack: MEGA Dream ex', '059', 2, { id: 'tcgdex-zh-tw-M2a-059', language: 'Chinese (Traditional)' }),
  ], 'pokemon');
  library.forget('pokemon');
  const languagesOf = (answer) => answer.cards.rows.map(({ card }) => `${card.language} ${card.name}`);
  const japanese = ['Japanese ナンジャモのタイカイデン', "Japanese Iono's Kilowattrel"];
  assert.deepStrictEqual(languagesOf(await ask('059/193')), ['English Arctibax', ...japanese, "Chinese (Traditional) Iono's Kilowattrel"],
    'every card that has the number printed, the language set first, and no card twice in translation');
  assert.deepStrictEqual(languagesOf(await ask('m2a 059/193')).slice(0, 2), japanese, 'a set code means its copy at TCGplayer too, Japanese before Chinese');
  assert.deepStrictEqual(languagesOf(await ask('iono kilowattrel m2a'))[0], japanese[1]);
  assert.deepStrictEqual(languagesOf(await ask('059/193 025')), ['English Pikachu', 'English Arctibax'], 'unless every number has its size');
  // A line of an imported list says its language, English where it does not.
  const { suggest } = require('../src/finder/suggest');
  const line = (language) => ({ item: { name: '059/193', language, game: 'pokemon' }, reason: 'missing_identity', candidates: [] });
  const suggested = await suggest([line('English'), line('Japanese')]);
  assert.deepStrictEqual(suggested.map(x => x.candidates.map(c => c.language)), [['English'], ['Japanese', 'Japanese']]);
  // Japan's SM8 is not Lost Thunder.
  await set('sm8', 'Lost Thunder', 214, 236, '2018-11-02');
  await cacheNormalizedCards([full('x', 'Lugia', 'tcgp-ja-sm8', 'SM8: Super-Burst Impact', '59', 2, { id: 'tcgplayer-1', language: 'Japanese' })], 'pokemon');
  library.forget('pokemon');
  assert.deepStrictEqual((await ask('sm8 059')).chips.map(c => c.val), ['Lost Thunder', '059']);
  // An old card of a source no longer used does not hide the one there is.
  await cacheNormalizedCards([full('x', 'Old', 'sv02', 'Paldea Evolved', '060', 1, { id: 'pokemontcg-old-60' }), full('x', 'Used', 'swsh7', 'Evolving Skies', '060', 1, { id: 'tcgdex-en-swsh7-060' })], 'pokemon');
  library.forget('pokemon');
  assert.deepStrictEqual(languagesOf(await ask('060/193')), ['English Used']);
  const old = (await db.run(`INSERT INTO collection (user_id, card_id, quantity, condition, printing, language, game) VALUES (?, 'pokemontcg-old-60', 1, 'Near Mint', 'Normal', 'English', 'pokemon'), (?, 'tcgdex-en-swsh7-060', 1, 'Near Mint', 'Normal', 'English', 'pokemon')`, [alice.id, alice.id])).lastID;
  assert.deepStrictEqual(names((await ask('mine 060/193')).have.rows), ['Old 060'], 'and of your own, only the ones asked for');
  await db.run('DELETE FROM collection WHERE id IN (?, ?)', [old, old - 1]);
  // Without a Japanese card here, a Traditional Chinese one still has its size from Japan's sets.
  const file = require.resolve('../src/finder/setSizes');
  const kept = require.cache[file];
  delete require.cache[file];
  const fresh = require(file);
  await db.run('DELETE FROM card_name_set_sizes');
  await quietly(async () => { fresh.ensure(new Set(['Chinese (Traditional)']), () => {}); await fresh.settled(); });
  require.cache[file] = kept;
  assert.strictEqual(fresh.sizeOf(await fresh.read(), 'Chinese (Traditional)', 'M2a'), 193);
  assert.deepStrictEqual(languagesOf(await ask('odd 059')), ['Phyrexian Arctibax'], 'nor is a card in a language that is not listed lost');
  assert.deepStrictEqual(languagesOf(await ask('059')), ['English Arctibax'], 'a number alone stays in the language set');
  assert.deepStrictEqual(languagesOf(await ask('025/165')), ['English Pikachu', 'Japanese ピカチュウ']);
  await db.run(`DELETE FROM card_cache WHERE set_id IN ('sv02', 'tcgp-ja-m2a', 'M2a', 'odd', 'tcgp-ja-sm8') OR id = 'tcgdex-en-swsh7-060'`);
  await db.run(`DELETE FROM sets WHERE id IN ('sv02', 'sm8')`);
  library.forget('pokemon');

  // --- 9. A list is refreshed by its differences, and never emptied by a bad answer -----------
  const again = async () => {
    await db.run(`UPDATE card_name_lists SET fetched_at = '2020-01-01 00:00:00', tried_at = '2020-01-01 00:00:00'`);
    const fresh = require.resolve('../src/finder/lists');
    delete require.cache[fresh];
    const l = require(fresh);
    const state = await l.ensure('pokemon', 'en');
    await l.settled();
    return state;
  };
  tcgdexCards = [...tcgdexCards.filter(c => c.id !== 'base1-15'), brief('sv03-223', '223', 'Charizard ex')];
  assert.strictEqual(await again(), 'ready', 'an old list is used while it is fetched again');
  library.forget('pokemon');
  r = await ask('charizard');
  assert.strictEqual(r.cards.total, 6);
  assert.strictEqual((await ask('venusaur')).cards.total, 0);
  tcgdexCards = tcgdexCards.slice(0, 2);
  await quietly(again);
  library.forget('pokemon');
  assert.strictEqual((await ask('charizard')).cards.total, 6, 'a fraction of the list is not the list');

  // --- 10. Magic: names first, the printings of one beside them -------------------------------
  const mtg = (q, more = {}) => finder.find({ user: alice, game: 'mtg', q, lang: 'en', ...more });
  await mtg('bolt');
  await lists.settled();
  r = await mtg('bolt');
  assert.strictEqual(r.list.state, 'ready');
  assert.deepStrictEqual(r.names.rows.map(n => [n.name, n.printings]), [['Lightning Bolt', null], ['Bolt Bend', null], ['Boltwave', null]], 'the best known first; not the online copy');
  assert.deepStrictEqual([r.printings.name, r.printings.total, r.printings.all, r.asking], ['Lightning Bolt', 0, false, 'open']);
  await mtg('bolt', { deep: true });
  await lookup.settled();
  r = await mtg('bolt');
  assert.deepStrictEqual([r.names.rows[0].printings, r.printings.total, r.printings.all, r.asking], [3, 3, true, null]);
  assert.deepStrictEqual(r.names.rows.map(n => [!!n.picture, n.printings]), [[true, 3], [true, null], [true, null]], 'and a picture for the other names');
  assert.strictEqual(requests.filter(u => u.endsWith('/cards/collection')).length, 1, 'in one question');
  assert.deepStrictEqual(r.printings.rows.map(x => x.card.price_trend), [1.5, 2, 400], 'cheapest first');
  assert.ok((await db.get(`SELECT looked_at FROM card_name_list WHERE ref = 'Lightning Bolt'`)).looked_at);
  r = await finder.printings({ user: alice, game: 'mtg', q: 'bolt', name: 'Lightning Bolt', lang: 'en', sort: 'dear', limit: 2 });
  assert.deepStrictEqual([r.printings.rows.map(x => x.card.price_trend), r.printings.total], [[400, 2], 3]);
  r = await finder.printings({ user: alice, game: 'mtg', q: 'bolt', name: 'Bolt Bend', lang: 'en' });
  assert.deepStrictEqual([r.printings.total, r.printings.all, r.asking], [1, false, 'open'], 'one is here, and the rest can be asked for');
  assert.strictEqual((await finder.printings({ user: alice, game: 'mtg', q: 'x', name: 'No such card', lang: 'en' })).printings, null);
  assert.deepStrictEqual((await mtg('"bolt bend"')).names.rows.map(n => n.name), ['Bolt Bend'], 'a whole name in quotes');
  // A line with filters is one question to Scryfall, in its own words.
  r = await mtg('bolt m10');
  assert.deepStrictEqual([r.names.total, r.printings.rows[0].card.number], [1, '146']);
  requests.length = 0;
  await mtg('bolt m10', { deep: true });
  await lookup.settled();
  assert.ok(requests.some(u => u.includes('bolt set:m10')), requests.join('\n'));
  r = await mtg('m10');
  assert.deepStrictEqual([r.names, r.sets.map(s => s.name), names(r.cards.rows)], [undefined, ['Magic 2010'], ['Lightning Bolt 146']], 'no name typed: cards, not names');
  assert.deepStrictEqual((await mtg('')).sets.map(s => s.name), ['Magic 2010'], 'token sets are not news');
  assert.deepStrictEqual((await mtg('fire ice')).names.rows.map(n => n.name), ['Fire // Ice']);
  // One with two faces is one card, whichever of its names it is called by, also once a
  // printing of it is here and after a restart; "Bind" is a card and so is "Bind // Loose".
  for (const [q, name] of [['delver', DELVER.name], ['insectile', DELVER.name]]) assert.deepStrictEqual((await mtg(q)).names.rows.map(n => n.name), [name]);
  await mtg('delver', { deep: true });
  await lookup.settled();
  for (const restarted of [false, true]) {
    if (restarted) library.forget('mtg');
    for (const q of ['delver', 'insectile', '"Delver of Secrets"', `"${DELVER.name}"`]) {
      r = await mtg(q);
      assert.deepStrictEqual([r.names.rows.map(n => [n.name, n.printings]), r.printings.total], [[['Delver of Secrets', 1]], 1], `${q} ${restarted}`);
    }
  }
  assert.deepStrictEqual((await mtg('bind')).names.rows.map(n => n.name), ['Bind', 'Bind // Loose']);
  // A filter about the card, whichever printing: names again.
  r = await mtg('t:instant c:r');
  assert.deepStrictEqual([r.names.rows.map(n => n.name), r.printings.name], [['Lightning Bolt', 'Bolt Bend', 'Boltwave'], 'Lightning Bolt'], 'the most played first');

  // The results page has a line for each card, until the line or the order is about printings.
  const magicPage = (q, more = {}) => finder.page({ user: alice, game: 'mtg', q, lang: 'en', ...more });
  const asks = async (q, more) => { requests.length = 0; await magicPage(q, { deep: true, ...more }); await lookup.settled(); return requests.filter(u => u.includes('/cards/search')).join('\n'); };
  r = await magicPage('bolt');
  assert.deepStrictEqual([r.byName, r.total, r.totals.all, r.rows.map(n => [n.name, n.printings, !!n.picture])],
    [true, 3, 3, [['Lightning Bolt', 3, true], ['Bolt Bend', null, true], ['Boltwave', null, true]]]);
  assert.deepStrictEqual([r.facets.sets, r.asking], [[], null], 'the names are all here, so nothing is asked');
  assert.deepStrictEqual((await magicPage('bolt', { sort: 'name' })).rows.map(n => n.name), ['Bolt Bend', 'Boltwave', 'Lightning Bolt']);
  assert.deepStrictEqual((await magicPage('bolt', { offset: 2 })).rows.map(n => n.name), ['Boltwave']);
  r = await magicPage('t:instant c:r');
  assert.deepStrictEqual([r.byName, r.rows.length], [true, 3]);
  assert.match(await asks('t:instant c:r'), /\(t:instant c:r\) order:edhrec unique:cards/, 'each card once, the most played first');
  r = await magicPage('"lightning bolt"');
  assert.deepStrictEqual([r.byName, r.name, r.total, r.unit], [undefined, 'Lightning Bolt', 3, 'printings'], 'one card: its printings');
  for (const scope of ['all', 'mine', 'wanted']) {
    r = await magicPage('bolt', { scope });
    assert.deepStrictEqual([r.totals.all, r.unit], [3, 'cards'], `as many cards on every tab: ${scope}`);
  }
  r = await magicPage('bolt', { sort: 'dear' });
  assert.deepStrictEqual([r.byName, names(r.rows).slice(0, 2)], [undefined, ['Lightning Bolt 161', 'Lightning Bolt 146']], 'an order of printings');
  assert.match(await asks('bolt', { sort: 'cheap' }), /\(bolt\) order:usd direction:asc unique:prints/, 'so that the first ones to come are the cheapest');
  assert.deepStrictEqual([(await magicPage('bolt m10')).byName, names((await magicPage('t:instant m10')).rows)], [undefined, ['Lightning Bolt 146']]);

  // What only Scryfall can answer (f:, otag:, border:) it is asked, and its answer is the
  // answer: any printing of the cards it names, or the very printings.
  await db.run(`INSERT INTO collection (user_id, card_id, quantity, condition, printing, language, game) VALUES (?, 'mtg-b1', 2, 'Near Mint', 'Normal', 'English', 'mtg')`, [alice.id]);
  const answered = async (q) => { await mtg(q, { deep: true }); await lookup.settled(); return mtg(q); };
  r = await mtg('f:modern');
  assert.deepStrictEqual([r.bad, r.names.total, r.asking, r.have.copies], [[], 0, 'open', 0]);
  r = await answered('f:modern');
  assert.deepStrictEqual([r.names.rows.map(n => [n.name, n.have]), r.printings.total], [[['Lightning Bolt', 2], ['Bolt Bend', 0]], 3]);
  r = await magicPage('f:modern');
  assert.deepStrictEqual([r.byName, r.total, r.totals.cards], [true, 2, 1]);
  r = await answered('border:white');
  assert.deepStrictEqual([r.names, r.cards.total, names(r.have.rows), r.have.copies], [undefined, 1, ['Lightning Bolt 146'], 2], 'that printing, not the card');
  await answered('otag:removal');
  r = await magicPage('otag:removal');
  assert.deepStrictEqual([r.total, r.rows.length, r.totals.cards], [900, 1, null], 'how many of 900 are theirs, one page does not tell');
  await answered('t:instant order:power');
  assert.deepStrictEqual((await magicPage('t:instant order:power')).rows.map(n => n.name), ['Boltwave', 'Lightning Bolt'], 'in the order it was asked for');
  assert.deepStrictEqual((await magicPage('t:instant order:power', { scope: 'mine' })).bad, [], 'which is no filter that fails on their own cards');
  for (const [q, scope] of [['f:modern is:mine', 'all'], ['f:modern bolt', 'mine']]) {
    r = await magicPage(q, { scope });
    assert.deepStrictEqual([r.bad.map(b => b.code), r.totals.mine], [['unsupportedKeyword'], 1], 'of what they own it says nothing, and the rest of the line counts');
  }
  assert.deepStrictEqual((await ask('f:modern pikachu')).bad.map(b => b.code), ['unsupportedKeyword'], 'and only of Magic');

  // --- 11. The results page ------------------------------------------------------------------
  const pageOf = (more) => finder.page({ user: alice, game: 'pokemon', lang: 'en', ...more });
  r = await pageOf({ q: 'charizard' });
  assert.strictEqual(r.name, 'Charizard', 'the card the words are the name of');
  assert.strictEqual((await pageOf({ q: 'char' })).name, null);
  assert.deepStrictEqual(r.totals, { all: 6, mine: 4, cards: 2, copies: 5, wanted: 0 });
  assert.deepStrictEqual(names(r.rows), ['Charizard 4', 'Charizard ex 006', 'Charizard ex 183', 'Charizard ex 199', 'Charizard ex 125', 'Charizard ex 223']);
  assert.deepStrictEqual(r.rows.map(x => x.have), [1, 4, 0, 0, 0, 0]);
  assert.deepStrictEqual(r.rows[1].entries, [damaged, played, inBinder], 'every copy of it, the newest first');
  assert.deepStrictEqual(r.facets.sets.map(s => [s.name, s.n, s.on]), [['151', 3, false], ['Obsidian Flames', 2, false], ['Base Set', 1, false]]);
  assert.deepStrictEqual(r.facets.prices.map(p => p.n), [0, 1, 1]);
  r = await pageOf({ q: 'charizard set:151' });
  assert.deepStrictEqual([r.total, r.facets.sets.map(s => [s.name, s.n, s.on])], [3, [['151', 3, true], ['Obsidian Flames', 2, false], ['Base Set', 1, false]]], 'the other sets stay to choose from');
  r = await pageOf({ q: 'charizard', scope: 'mine', sort: 'dear' });
  assert.deepStrictEqual([r.total, r.rows.map(x => x.card.number)], [4, ['4', '006', '006', '006']]);
  assert.deepStrictEqual(r.facets.sets.map(s => [s.name, s.n]), [['151', 3], ['Base Set', 1]], 'counted are the lines there would be: their own');
  r = await pageOf({ q: 'charizard over $20', scope: 'mine' });
  assert.deepStrictEqual([r.total, r.facets.prices.filter(p => p.n).map(p => [p.from, p.n]), r.facets.sets.map(s => [s.name, s.n])], [3, [[5, 3], [50, 1]], [['151', 2], ['Base Set', 1]]],
    'by what each copy is worth: the damaged one is under $20');
  assert.deepStrictEqual(names((await pageOf({ q: 'charizard', limit: 2, offset: 4 })).rows), ['Charizard ex 125', 'Charizard ex 223']);
  r = await pageOf({ q: 'umbreon', scope: 'wanted' });
  assert.deepStrictEqual([names(r.rows), r.facets.sets.map(s => s.n)], [['Umbreon VMAX 215'], [1]]);
  assert.deepStrictEqual(names((await pageOf({ q: 'charizard', sort: 'dear', limit: 2 })).rows), ['Charizard 4', 'Charizard ex 006']);

  // --- 12. The other games --------------------------------------------------------------------
  assert.deepStrictEqual(await finder.elsewhere({ q: 'bolt', others: ['mtg', 'lorcana'] }), [{ game: 'mtg', cards: 5 }]);
  assert.deepStrictEqual(await finder.elsewhere({ q: '100%', others: ['mtg'] }), []);
  // All games: what each has, as find() answers it.
  const each = async (q, more) => (await finder.every({ user: alice, games: ['pokemon', 'mtg', 'lorcana'], q, lang: 'en', ...more })).answers;
  r = await each('bolt', { have: 2, limit: 3 });
  assert.deepStrictEqual(r.map(a => [a.game, (a.names || a.cards).total]), [['pokemon', 0], ['mtg', 3], ['lorcana', 0]]);
  assert.strictEqual(r[1].printings.name, r[1].names.rows[0].name);
  r = await each('charizard', { have: 0, limit: 0 }); // only counted
  assert.deepStrictEqual([r[0].have.copies, r[0].have.rows, r[0].cards.rows, r[0].cards.total > 3], [5, [], [], true]);
  assert.strictEqual((await each('bolt', { limit: 0 }))[1].printings, undefined);
  assert.deepStrictEqual([(await each('zard'))[0].inside, (await each('char'))[0].inside], [true, false], 'inside a word, or how one starts');

  // --- 13. A source without a list: the search goes to it, and its cards alone are shown --------
  await db.run(`UPDATE app_settings SET pokemon_provider = 'pokemontcg' WHERE id = 1`);
  r = await ask('charizard');
  assert.deepStrictEqual([r.list.state, names(r.cards.rows), r.have.copies, r.asking], ['none', ['リザードンex 006'], 5, 'open'],
    'what you own stays findable; the Japanese card still has its source');
  await db.run(`UPDATE app_settings SET pokemon_provider = 'tcgdex' WHERE id = 1`);

  // --- 14. A source that is down ------------------------------------------------------------------
  down = true;
  requests.length = 0;
  r = await finder.find({ user: alice, game: 'pokemon', q: 'charizard', lang: 'de' });
  assert.strictEqual(r.list.state, 'loading');
  await quietly(lists.settled);
  r = await finder.find({ user: alice, game: 'pokemon', q: 'charizard', lang: 'de' });
  assert.strictEqual(r.list.state, 'failed');
  assert.ok(r.cards.total > 0, 'what is here is still found');
  assert.strictEqual(requests.length, 1, 'and it is not asked again at the next key');
}

main().then(() => 0, (error) => { console.error(error); return 1; }).then(async (code) => {
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmpDb + suffix); } catch { /* already gone */ } }
  if (!code) console.log('finder tests passed');
  process.exit(code);
});
