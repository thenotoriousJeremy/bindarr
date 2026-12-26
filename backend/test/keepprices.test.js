// A Magic or Lorcana card somebody holds keeps its price on a day its source quotes
// none: a search, a set page or the price job used to write the empty price over it.
//
// Offline: axios's default adapter answers before any provider module makes its client.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-keepprices-${process.pid}.db`);
const clean = () => { for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmpDb + s); } catch { /* not there */ } } };
clean();
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const axios = require('axios');
let quoted = {};   // what the source quotes today
const raw = {
  scryfall: () => ({ id: 'bolt', oracle_id: 'o1', name: 'Lightning Bolt', lang: 'en', set: 'lea', set_name: 'Alpha', collector_number: '161', type_line: 'Instant', rarity: 'common', prices: quoted }),
  lorcast: () => ({ id: 'elsa', name: 'Elsa', version: 'Snow Queen', collector_number: '41', set: { code: '1', name: 'The First Chapter' }, rarity: 'Rare', lang: 'en', prices: quoted }),
};
axios.defaults.adapter = async (config) => {
  const url = /^https?:/.test(config.url) ? config.url : `${config.baseURL || ''}${config.url}`;
  let data;
  if (/lorcast/.test(url)) data = /search/.test(url) ? { results: [raw.lorcast()] } : raw.lorcast();
  else if (/collection/.test(url)) data = { data: [raw.scryfall()], not_found: [] };
  else if (/search/.test(url)) data = { data: [raw.scryfall()], total_cards: 1, has_more: false };
  else data = raw.scryfall();
  return { data, status: 200, statusText: 'OK', headers: {}, config, request: {} };
};

const db = require('../src/db');
const GAMES = {
  mtg: { api: require('../src/scryfallApi'), id: 'mtg-bolt', name: 'Lightning Bolt' },
  lorcana: { api: require('../src/lorcastApi'), id: 'lorcana-elsa', name: 'Elsa' },
};
const stored = (id) => db.get(`SELECT price_trend, price_normal, price_holofoil, price_etched, price_currency FROM card_cache WHERE id = ?`, [id]);
const history = async (id) => (await db.all(`SELECT price FROM price_history WHERE card_id = ? ORDER BY recorded_at`, [id])).map(r => r.price);

async function main() {
  await db.initDb();
  const me = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('a', 'x', 'admin', 'a')`)).lastID;

  for (const [game, { api, id, name }] of Object.entries(GAMES)) {
    const search = async () => {
      const { cards } = await api.searchCards({ name, scope: 'internet' });
      return cards.find(c => c.id === id);
    };
    const full = { usd: '4.00', usd_foil: '20.00' };

    // Nobody holds it: the row is what the source says.
    quoted = full;
    await search();
    quoted = {};
    await search();
    assert.strictEqual((await stored(id)).price_trend, 0, `${game}: a card nobody holds follows its source`);

    quoted = full;
    await search();
    await db.run(`INSERT INTO collection (user_id, card_id, list_type) VALUES (?, ?, 'collection')`, [me, id]);

    // Nothing quoted: the whole price stays, and the search answers with it.
    quoted = {};
    const found = await search();
    let row = await stored(id);
    assert.deepStrictEqual([row.price_trend, row.price_normal, row.price_holofoil, row.price_currency], [4, 4, 20, 'USD'], `${game}: an empty price is not written`);
    assert.strictEqual(found.price_trend, 4, `${game}: the search shows the price that is stored`);

    // Only the foil is quoted: it moves, and the card is not suddenly worth its foil.
    quoted = { usd_foil: '25.00' };
    await search();
    row = await stored(id);
    assert.deepStrictEqual([row.price_trend, row.price_normal, row.price_holofoil], [4, 4, 25], `${game}: one missing finish`);

    // The price job: the same, and no jump in the history.
    quoted = { usd: '5.00', usd_foil: '25.00' };
    await api.updateCollectionPrices(true);
    quoted = { usd_foil: '30.00' };
    await api.updateCollectionPrices(true);
    quoted = {};
    await api.updateCollectionPrices(true);
    row = await stored(id);
    assert.deepStrictEqual([row.price_trend, row.price_normal, row.price_holofoil], [5, 5, 30], `${game}: the price job`);
    assert.deepStrictEqual(await history(id), [5], `${game}: a foil's price is not the card's`);

    // A real change still goes through, down as well as up.
    quoted = { usd: '3.00', usd_foil: '10.00' };
    await search();
    row = await stored(id);
    assert.deepStrictEqual([row.price_trend, row.price_normal, row.price_holofoil], [3, 3, 10], `${game}: a new price`);
  }

  // Magic alone: an etched foil's price, and a switch to the other marketplace.
  const { api, id, name } = GAMES.mtg;
  const search = () => api.searchCards({ name, scope: 'internet' });
  quoted = { usd: '3.00', usd_etched: '40.00' };
  await search();
  quoted = { usd: '3.00' };
  await search();
  assert.strictEqual((await stored(id)).price_etched, 40, 'an etched price stays too');
  quoted = { eur: '2.00' };
  await search();
  const row = await stored(id);
  assert.deepStrictEqual([row.price_trend, row.price_normal, row.price_holofoil, row.price_etched, row.price_currency], [2, 2, null, null, 'EUR'], 'dollars and euros are never mixed in one card');
  console.log('PASS keepprices');
}

main().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => db.dbConnection.close(clean));
