// What a scan catalog of another language is built from (cardSets.fetchTcgdexSet): a card
// TCGdex has no picture of in the language is cached with the one that is shown for it.
//
// Offline: TCGdex is stubbed at axios.
// No framework — plain node + assert. Run: `node test/borrowedpictures.test.js`
const assert = require('assert');
const os = require('os');
const path = require('path');

process.env.DB_PATH = path.join(os.tmpdir(), `bindarr-borrowedpictures-${process.pid}.db`);
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';

const SETS = {
  '/pt/sets/swsh4.5sv': { id: 'swsh4.5sv', name: 'Destinos Brilhantes', cards: [{ id: 'swsh4.5sv-SV077', localId: 'SV077', name: 'Weezing de Galar' }] },
  '/ja/sets/SV2a': { id: 'SV2a', name: '151', cards: [{ id: 'SV2a-001', localId: '001', name: 'フシギダネ' }] },
};
// Before anything makes its client: each takes this over from axios.
require('axios').defaults.adapter = async (config) => {
  const data = SETS[config.url.replace('https://api.tcgdex.net/v2', '')];
  assert.ok(data, `unexpected request: ${config.url}`);
  return { status: 200, statusText: 'OK', headers: {}, config, data };
};


const db = require('../src/db');
const cardSets = require('../src/cardSets');
const { cacheNormalizedCards } = require('../src/utils/cardCache');

async function main() {
  await db.initDb();

  // --- what the catalog is built from: Portuguese from the English card's picture
  await cacheNormalizedCards([{ id: 'tcgdex-en-swsh4.5sv-SV077', game: 'pokemon', set_id: 'swsh4.5sv', set_name: 'Shiny Vault', number: 'SV077', name: 'Galarian Weezing', language: 'English', image_url: 'https://pictures/weezing.jpg' }], 'pokemon');
  const kept = async (id) => (await db.get('SELECT name, language, image_url FROM card_cache WHERE id = ?', [id])) || null;
  assert.deepStrictEqual((await cardSets.cacheSetCards('pokemon', 'swsh4.5sv', 'Portuguese')).map(c => c.img), ['https://pictures/weezing.jpg']);
  assert.deepStrictEqual(await kept('tcgdex-pt-swsh4.5sv-SV077'), { name: 'Weezing de Galar', language: 'Portuguese', image_url: 'https://pictures/weezing.jpg' });

  // --- a card that was here without a picture gets one, and its own one once there is one
  await db.run(`UPDATE card_cache SET image_url = '' WHERE id = 'tcgdex-pt-swsh4.5sv-SV077'`);
  await cardSets.cacheSetCards('pokemon', 'swsh4.5sv', 'Portuguese');
  assert.strictEqual((await kept('tcgdex-pt-swsh4.5sv-SV077')).image_url, 'https://pictures/weezing.jpg');
  SETS['/pt/sets/swsh4.5sv'].cards[0].image = 'https://assets.tcgdex.net/pt/swsh/swsh4.5sv/SV077';
  await cardSets.cacheSetCards('pokemon', 'swsh4.5sv', 'Portuguese');
  assert.match((await kept('tcgdex-pt-swsh4.5sv-SV077')).image_url, /assets\.tcgdex\.net\/pt/);

  // --- a set with no picture anywhere is still said to have none
  await assert.rejects(cardSets.cacheSetCards('pokemon', 'SV2a', 'Japanese'), /no pictures/);
}

main().then(() => { console.log('borrowedpictures: ok'); process.exit(0); }, (e) => { console.error(e); process.exit(1); });
