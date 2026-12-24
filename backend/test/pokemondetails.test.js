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
    const rarities = part.map(c => (c.id === 'sv1-4' ? null : { id: c.id, rarity: c.id === 'sv1-5' ? 'None' : 'Rare' }));
    return { data: { errors: [{ message: 'Cannot return null' }], data: { rarities, cards: part } } };
  };

  assert.deepStrictEqual(await details.fillAll(), { filled: 102 });
  assert.deepStrictEqual(asked, [['sv1-', 1, 'en'], ['sv1-', 2, 'en'], ['SV5a-', 1, 'ja']], 'a set at a time, in its language');
  const first = await row('tcgdex-en-sv1-1');
  assert.deepStrictEqual([first.supertype, first.subtypes, first.types, first.rarity], ['Pokémon', '["Stage 1"]', '["Fire"]', 'Rare']);
  assert.ok(first.last_updated < '1970-01-02', 'still asked for whole when added: it has no price');
  assert.strictEqual((await row('tcgdex-en-sv1-3')).supertype, 'Trainer');
  assert.strictEqual((await row('tcgdex-en-sv1-4')).rarity, null, 'an unknown rarity is not Common');
  assert.strictEqual((await row('tcgdex-en-sv1-5')).rarity, null);
  assert.strictEqual((await row('tcgdex-en-sv1-2')).rarity, 'Promo', 'a card already known is left alone');
  assert.strictEqual((await row('tcgdex-ja-SV5a-1')).types, '["Grass"]');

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
