// English sets that are here twice (utils/twinSets.js): which of the two is listed and
// found, and that the hidden one is back once somebody has a card of it. And the English
// picture on another language's card (englishPictures.js).
//
// Offline: TCGdex is stubbed. No framework — plain node + assert.
// Run: `node test/twinsets.test.js`
const assert = require('assert');
const os = require('os');
const path = require('path');

process.env.DB_PATH = path.join(os.tmpdir(), `bindarr-twinsets-${process.pid}.db`);
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';

const express = require('express');
const db = require('../src/db');
const tcgdexApi = require('../src/tcgdexApi');
const { cacheNormalizedCards } = require('../src/utils/cardCache');
const { hiddenSets, TWINS } = require('../src/utils/twinSets');
const englishPictures = require('../src/englishPictures');
const library = require('../src/finder/library');
const match = require('../src/finder/match');
require('../src/pokemonTcgplayer').ensure = async () => {};

const card = (id, set_id, set_name, number, name, more = {}) => ({ id, game: 'pokemon', set_id, set_name, number, name, language: 'English', image_url: '', ...more });
const picture = (code, id) => `https://assets.tcgdex.net/${code}/x/${id}/low.webp`;

// TCGdex's list of each language's cards; none until a part below has some.
const lists = {};
const asked = [];
tcgdexApi.client.get = async (url) => { asked.push(url); return { data: lists[url.split('/')[1]] || [] }; };

async function main() {
  await db.initDb();
  await db.run(`INSERT INTO users (id, username, password_hash, share_token) VALUES (1, 'ash', 'x', 's')`);
  for (const [id, name] of [
    ['30th', '30th Celebration'], ['30th-c', '30th Classic Collection'], ['tcgp-en-g24837', 'ME: 30th Celebration Classic Collection'],
    ['swsh12tg', 'Silver Tempest Trainer Gallery'], ['tcgp-en-sittg', 'SWSH12: Silver Tempest Trainer Gallery'],
    ['2019sm', "McDonald's Collection 2019"],
  ]) await db.run(`INSERT INTO sets (id, name, total, release_date, game) VALUES (?, ?, 30, '2026/09/16', 'pokemon')`, [id, name]);
  await cacheNormalizedCards([
    card('tcgdex-en-30th-B', '30th', '30th Celebration', 'B', 'Mew', { image_url: picture('en', 'B'), price_trend: 3913, tcgplayer_product_id: 717609 }),
    card('tcgdex-en-30th-c-004', '30th-c', '30th Classic Collection', '004', 'Genesect EX'),
    card('tcgplayer-1', 'tcgp-en-g24837', 'ME: 30th Celebration Classic Collection', '4', 'Charizard', { image_url: 'charizard.jpg' }),
    card('tcgdex-en-swsh12tg-TG01', 'swsh12tg', 'Silver Tempest Trainer Gallery', 'TG01', 'Braixen'),
    card('tcgplayer-2', 'tcgp-en-sittg', 'SWSH12: Silver Tempest Trainer Gallery', 'TG01', 'Braixen', { image_url: 'braixen.jpg' }),
    card('tcgdex-fr-swsh12tg-TG01', 'swsh12tg', 'Galerie', 'TG01', 'Roussil', { language: 'French' }),
    card('tcgdex-en-2019sm-1', '2019sm', "McDonald's Collection 2019", '1', 'Caterpie'),
  ], 'pokemon');

  // --- which are hidden
  assert.deepStrictEqual([...await hiddenSets()], [['swsh12tg', 'tcgp-en-sittg'], ['30th-c', 'tcgp-en-g24837']], "McDonald's 2019 has no other here");
  assert.strictEqual(new Set(Object.values(TWINS)).size, Object.keys(TWINS).length, 'no set stands for two');

  const app = express();
  app.use('/api/sets', require('../src/routes/sets'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const listed = async () => (await fetch(`http://127.0.0.1:${server.address().port}/api/sets?game=pokemon&lang=en`)).json();
  const sets = await listed();
  assert.deepStrictEqual(sets.map(s => s.id).sort(), ['2019sm', '30th', 'tcgp-en-g24837', 'tcgp-en-sittg']);
  const celebration = sets.find(s => s.id === '30th');
  assert.deepStrictEqual([celebration.card_url, celebration.card_spare_url], [picture('en', 'B'), 'https://tcgplayer-cdn.tcgplayer.com/product/717609_200w.jpg']);

  // --- the search: not its cards, but its name and its code still mean the set
  const shown = async () => {
    library.forget('pokemon');
    const lib = await library.open('pokemon');
    const inUse = await match.fromSourceInUse('pokemon');
    return { lib, ids: lib.rows.filter(inUse).map(r => r.id).sort() };
  };
  const { lib, ids } = await shown();
  assert.deepStrictEqual(ids, ['tcgdex-en-2019sm-1', 'tcgdex-en-30th-B', 'tcgdex-fr-swsh12tg-TG01', 'tcgplayer-1', 'tcgplayer-2'], 'the French one has no other');
  assert.strictEqual(lib.setOf.get('swsh12tg').shownAs, 'tcgp-en-sittg');
  const { find } = require('../src/finder/answer');
  const user = { id: 1, settings: {} };
  const found = async (q, lang) => {
    const a = await find({ user, game: 'pokemon', q, lang });
    const cards = JSON.stringify([a.have, a.cards, a.names, a.printings, a.rows, a.more]);
    return { sets: (a.sets || []).map(s => s.id), cards: [...new Set(cards.match(/(tcgdex-|tcgplayer-)[\w-]+/g))].sort() };
  };
  assert.deepStrictEqual(await found('30th classic collection', 'en'), { sets: ['tcgp-en-g24837'], cards: ['tcgplayer-1'] });
  for (const q of ['silver tempest trainer gallery', 'swsh12tg', 'swsh12tg tg01']) {
    assert.deepStrictEqual((await found(q, 'en')).cards, ['tcgplayer-2'], q);
    assert.deepStrictEqual((await found(q, 'fr')).cards, ['tcgdex-fr-swsh12tg-TG01'], `${q} in French`);
  }
  assert.ok(!(await found('', 'en')).sets.includes('30th-c'), 'nor among the newest');

  // --- somebody has a card of it
  await db.run(`INSERT INTO collection (user_id, card_id, quantity) VALUES (1, 'tcgdex-fr-swsh12tg-TG01', 1)`);
  assert.ok((await hiddenSets()).has('swsh12tg'), 'the French card is not of the English set');
  await db.run(`INSERT INTO collection (user_id, card_id, quantity) VALUES (1, 'tcgdex-en-30th-c-004', 1)`);
  assert.deepStrictEqual([...(await hiddenSets()).keys()], ['swsh12tg']);
  assert.ok((await listed()).some(s => s.id === '30th-c'));
  assert.ok((await shown()).ids.includes('tcgdex-en-30th-c-004'));
  server.close();

  // --- the English picture
  lists.en = [{ id: 'base3-18', localId: '18', name: 'Ditto', image: 'https://assets.tcgdex.net/en/base/base3/18' }];
  lists.es = [
    { id: 'base3-18', localId: '18', name: 'Ditto' },
    { id: 'base3-17', localId: '17', name: 'Zapdos', image: 'https://assets.tcgdex.net/es/base/base3/17' },
    { id: 'swsh12tg-TG01', localId: 'TG01', name: 'Braixen' },
    { id: '30th-c-004', localId: '004', name: 'Genesect EX' },
  ];
  await cacheNormalizedCards([
    card('tcgdex-es-base3-18', 'base3', 'Fósil', '18', 'Ditto', { language: 'Spanish' }),
    card('tcgdex-ja-base3-18', 'base3', '化石', '18', 'メタモン', { language: 'Japanese' }),
  ], 'pokemon');
  const finder = require('../src/finder/lists');
  await finder.wait('pokemon', 'es');
  const spanish = new Map((await db.all(`SELECT ref, image_url FROM card_name_list WHERE language = 'Spanish'`)).map(r => [r.ref, r.image_url]));
  const ditto = 'https://assets.tcgdex.net/en/base/base3/18/low.webp';
  assert.strictEqual(spanish.get('tcgdex-es-base3-18'), ditto, JSON.stringify([...spanish, asked]));
  assert.match(spanish.get('tcgdex-es-base3-17'), /\/es\/base\/base3\/17/, 'its own stays');
  assert.strictEqual(spanish.get('tcgdex-es-swsh12tg-TG01'), 'braixen.jpg', "TCGplayer's, where TCGdex has no English one");
  assert.ok(!spanish.get('tcgdex-es-30th-c-004'), 'not that of the Charizard numbered 4');

  // A card kept here has what the list has, without any English card at hand.
  assert.strictEqual(await englishPictures.fillPictures('es', 'tcgdex-es-base3-18'), 1);
  assert.strictEqual((await db.get(`SELECT image_url FROM card_cache WHERE id = 'tcgdex-es-base3-18'`)).image_url, ditto);

  // English does not answer: the language's own list is kept all the same.
  lists.it = [{ id: 'base3-18', localId: '18', name: 'Ditto' }];
  const answering = tcgdexApi.client.get;
  tcgdexApi.client.get = async (url) => { if (url.startsWith('/en/')) throw new Error('timeout'); return answering(url); };
  assert.strictEqual(await finder.wait('pokemon', 'it'), 'ready');
  tcgdexApi.client.get = answering;

  // From the English cards, for a language without a list.
  await db.run(`DELETE FROM card_name_list WHERE language = 'Spanish'`);
  await db.run(`UPDATE card_cache SET image_url = '' WHERE id = 'tcgdex-es-base3-18'`);
  await db.run(`INSERT INTO card_name_list (game, language, ref, name, image_url) VALUES ('pokemon', 'English', 'tcgdex-en-base3-18', 'Ditto', ?)`, [ditto]);
  const kept = async (id) => (await db.get(`SELECT image_url FROM card_cache WHERE id = ?`, [id])).image_url;
  assert.strictEqual(await englishPictures.fillPictures('ja'), 0);
  assert.strictEqual(await englishPictures.fillPictures('es', 'tcgdex-es-base3-18'), 1);
  assert.deepStrictEqual([await kept('tcgdex-es-base3-18'), await kept('tcgdex-ja-base3-18')], [ditto, '']);
  const own = picture('es', '18');
  await cacheNormalizedCards([card('tcgdex-es-base3-18', 'base3', 'Fósil', '18', 'Ditto', { language: 'Spanish', image_url: own })], 'pokemon');
  assert.strictEqual(await englishPictures.fillPictures('es'), 0);
  assert.strictEqual(await kept('tcgdex-es-base3-18'), own, 'its own takes over');

  // TCGdex has the last promos of an era in no language: TCGplayer's picture, for the
  // English card in the search as well, and without anybody having opened that one.
  const tcgcsv = require('../src/tcgcsvApi');
  tcgcsv.getGroups = async () => [{ groupId: 1861, name: 'SM Promos', abbreviation: 'SMP' }];
  tcgcsv.getProducts = async () => [
    { productId: 197873, name: 'Garchomp & Giratina GX', number: 'SM193' },
    { productId: 5, name: 'Pikachu', number: 'SM194' },
    { productId: 6, name: 'Pikachu [Staff]', number: 'SM194' },
    { productId: 7, name: 'Eevee', number: 'SM195', imageUrl: null },
    { productId: 8, name: 'Mew (Jumbo)', number: 'SM196' },
    { productId: 9, name: 'Mew [Staff]', number: 'SM196' },
  ];
  await db.run(`INSERT INTO sets (id, name, total, release_date, game) VALUES ('smp', 'SM Black Star Promos', 248, '2017/02/03', 'pokemon')`);
  const promo = (n, name) => ({ id: `smp-SM${n}`, localId: `SM${n}`, name });
  lists.en = [...lists.en, promo(193, 'Garchomp & Giratina GX'), promo(194, 'Pikachu'), promo(195, 'Eevee'), promo(196, 'Mew')];
  lists.pt = [promo(193, 'Garchomp e Giratina GX'), promo(194, 'Pikachu'), promo(195, 'Eevee'), promo(196, 'Mew')];
  const sold = (id) => `https://tcgplayer-cdn.tcgplayer.com/product/${id}_200w.jpg`;
  await db.run(`DELETE FROM card_name_list WHERE language = 'English'`);
  await db.run(`INSERT INTO card_name_list (game, language, ref, name, set_id, number)
    VALUES ('pokemon', 'English', 'tcgdex-en-smp-SM193', 'Garchomp & Giratina GX', 'smp', 'SM193'), ('pokemon', 'English', 'tcgdex-en-smp-SM194', 'Pikachu', 'smp', 'SM194')`);
  await cacheNormalizedCards([card('tcgdex-pt-smp-SM193', 'smp', 'Sol e Lua Promos', 'SM193', 'Garchomp & Giratina GX', { language: 'Portuguese' })], 'pokemon');
  assert.strictEqual(await englishPictures.fillPictures('pt', 'tcgdex-pt-smp-SM193'), 1, 'a card just added');
  assert.strictEqual(await kept('tcgdex-pt-smp-SM193'), sold(197873));
  // Read afresh: the searches above asked for the English list when there was none.
  await db.run('DELETE FROM card_name_lists');
  delete require.cache[require.resolve('../src/finder/lists')];
  const again = require('../src/finder/lists');
  for (const code of ['pt', 'en']) {
    assert.strictEqual(await again.wait('pokemon', code), 'ready');
    const pictures = (await db.all(`SELECT image_url FROM card_name_list WHERE ref LIKE ? ORDER BY ref`, [`tcgdex-${code}-smp-%`])).map(r => r.image_url);
    assert.deepStrictEqual(pictures, [sold(197873), sold(5), null, null], `${code}: none where TCGplayer has none, or two that could be it`);
  }

  console.log('twinsets tests passed');
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
