// Rarity and type for the Pokémon cards known only from a set list (pokemonDetails.js).
// Offline: the request is stubbed. Run: `node test/pokemondetails.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-pokemondetails-${process.pid}.db`);
process.env.DB_PATH = tmpDb;

const db = require('../src/db');
const tcgdexApi = require('../src/tcgdexApi');
const tcgcsv = require('../src/tcgcsvApi');
const details = require('../src/pokemonDetails');

const brief = (id, set, lang, code) => ({
  id: `tcgdex-${code}-${id}`, name: id, printed_name: id, supertype: '', subtypes: [], types: [], rarity: 'Common',
  set_id: set, set_name: set, number: id.split('-')[1], image_url: '', language: lang, game: 'pokemon',
});
const row = (id) => db.get(`SELECT supertype, subtypes, types, rarity, last_updated FROM card_cache WHERE id = ?`, [id]);

async function main() {
  await db.initDb();
  const cards = Array.from({ length: 102 }, (_, i) => brief(`sv1-${i + 1}`, 'sv1', 'English', 'en'));
  await tcgdexApi.cacheCards([...cards, brief('SV5a-1', 'SV5a', 'Japanese', 'ja')], { incomplete: true });
  await db.run(`UPDATE card_cache SET supertype = 'Trainer', rarity = 'Promo' WHERE id = 'tcgdex-en-sv1-2'`);

  const asked = [];
  let down = false;
  let noRarity = false;
  tcgdexApi.client.post = async (url, body) => {
    if (down) throw new Error('down');
    const { id, page } = body.variables;
    asked.push([id, page, /lang: "(\w+)"/.exec(body.query)[1]]);
    // The filter matches inside other ids, as TCGdex's does.
    const all = id === 'sv1-' ? [{ id: 'xsv1-1', category: 'Energy' }, ...cards.map((c, i) => ({
      id: c.id.slice('tcgdex-en-'.length), category: i === 2 ? 'Trainer' : 'Pokemon', types: i === 2 ? null : ['Fire'], stage: i === 2 ? null : 'Stage1',
    }))] : [{ id: 'SV5a-1', category: 'Pokemon', types: ['Grass'], stage: 'Basic' }];
    const part = all.slice((page - 1) * 100, page * 100);
    // A card with no rarity is null there, and one says 'None'.
    const rarities = part.map(c => (noRarity || c.id === 'sv1-4' ? null : { id: c.id, rarity: c.id === 'sv1-5' ? 'None' : 'Rare' }));
    return { data: { errors: [{ message: 'Cannot return null' }], data: { rarities, cards: part } } };
  };

  assert.deepStrictEqual(await details.fillAll(), { filled: 102 });
  assert.deepStrictEqual(asked, [['sv1-', 1, 'en'], ['sv1-', 2, 'en'], ['SV5a-', 1, 'ja']], 'a set at a time, in its language');
  const first = await row('tcgdex-en-sv1-1');
  assert.deepStrictEqual([first.supertype, first.subtypes, first.types, first.rarity], ['Pokémon', '["Stage 1"]', '["Fire"]', 'Rare']);
  assert.ok(first.last_updated < '1970-01-02', 'still asked for whole when added: it has no price');
  assert.strictEqual((await row('tcgdex-en-sv1-3')).supertype, 'Trainer');
  assert.strictEqual((await row('tcgdex-en-sv1-4')).rarity, null, 'an unknown rarity is not Common');
  assert.strictEqual((await row('tcgdex-en-sv1-5')).rarity, 'None', 'nothing printed on it, which is known');
  assert.strictEqual((await row('tcgdex-en-sv1-2')).rarity, 'Promo', 'a card already known is left alone');
  assert.strictEqual((await row('tcgdex-ja-SV5a-1')).types, '["Grass"]');

  // TCGplayer's data, once the price sync has some.
  tcgcsv.getGroups = async (category) => (category === 85 ? [{ groupId: 5, name: 'SV5a: Crimson Haze', abbreviation: 'SV5a' }] : [{ groupId: 1, name: 'SV1', abbreviation: 'SV1' }]);
  tcgcsv.getProducts = async (category) => (category === 85
    ? [{ productId: 1, number: '001/066', rarity: 'Special Art Rare' }, { productId: 2, number: '002/066', rarity: 'Ultra Rare' }]
    : [{ productId: 3, number: '004/198', rarity: 'Rare' }, { productId: 4, number: '005/198', rarity: 'Rare' }, { productId: 5, number: '005/198', rarity: 'Promo' }]);
  await db.run(`UPDATE card_cache SET rarity = NULL WHERE id = 'tcgdex-ja-SV5a-1'`);
  await tcgdexApi.cacheCards([{ ...brief('SV5a-2', 'SV5a', 'Japanese', 'ja'), supertype: 'Pokémon', types: ['Fire'], rarity: null }]);
  assert.strictEqual((await row('tcgdex-ja-SV5a-2')).rarity, null, 'a whole card with no rarity is not Common');
  noRarity = true;
  await details.fillAll();
  noRarity = false;
  assert.strictEqual((await row('tcgdex-ja-SV5a-1')).rarity, 'Special illustration rare', "in the words of TCGdex's cards");
  assert.strictEqual((await row('tcgdex-ja-SV5a-2')).rarity, 'Hyper rare');
  assert.strictEqual((await row('tcgdex-en-sv1-4')).rarity, 'Rare');
  assert.strictEqual((await row('tcgdex-en-sv1-5')).rarity, 'None', 'two products that disagree say nothing');
  await tcgdexApi.cacheCards([{ ...brief('SV5a-2', 'SV5a', 'Japanese', 'ja'), supertype: 'Pokémon', types: ['Fire'], rarity: null }]);
  assert.strictEqual((await row('tcgdex-ja-SV5a-2')).rarity, 'Hyper rare', 'fetching the card again keeps it');

  asked.length = 0;
  assert.deepStrictEqual(await details.fillAll(), { filled: 0 });
  assert.deepStrictEqual(asked, [], 'nothing lacking, nothing asked');

  await tcgdexApi.cacheCards(['a', 'b', 'c', 'd'].map(s => brief(`${s}-1`, s, 'English', 'en')), { incomplete: true });
  down = true;
  const { warn } = console;
  console.warn = () => {};
  await assert.rejects(details.fillAll(), /down/, 'TCGdex down is a failed run, which the scheduler repeats');
  console.warn = warn;
  console.log('pokemondetails.test.js: all assertions passed');
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(async () => {
    await new Promise(r => db.dbConnection.close(() => r()));
    for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmpDb + s); } catch { /* gone */ } }
  });
