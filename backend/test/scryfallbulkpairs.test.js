// Two rows naming one printing (a foil and a non-foil copy of the same set and
// collector number) must both pair with the card Scryfall returns. Keyed by
// printing alone, the second row overwrote the first and a ManaBox import lost
// every non-foil copy of a card it also listed as foil.
// Run: `node test/scryfallbulkpairs.test.js`
const assert = require('assert');
const os = require('os');
const path = require('path');

process.env.DB_PATH = path.join(os.tmpdir(), `bindarr-bulkpairs-${process.pid}.db`);
const scryfallApi = require('../src/scryfallApi');

let sent;
scryfallApi.client.defaults.adapter = async (config) => {
  sent = JSON.parse(config.data).identifiers;
  const data = sent.map(({ set, collector_number }) => ({
    id: '00000000-0000-0000-0000-000000000339', name: 'Mountain', set, collector_number,
    set_name: 'Seventh Edition', prices: {}, image_uris: {}
  }));
  return { status: 200, statusText: 'OK', headers: {}, config, data: { object: 'list', data, not_found: [] } };
};

(async () => {
  const { pairs } = await scryfallApi.bulkFetchByIdentifier([
    { set_id: '7ED', number: '339', printing: 'Normal', quantity: 6 },
    { set_id: '7ED', number: '339', printing: 'Holofoil', quantity: 1 }
  ]);
  assert.strictEqual(sent.length, 1, 'one printing is asked for once');
  assert.deepStrictEqual(pairs.map(p => p.row.printing).sort(), ['Holofoil', 'Normal']);

  // A card with two names is known by its front one there, and answered with both.
  const real = ['Fire // Ice', 'Delver of Secrets // Insectile Aberration', 'Bind', 'Sol Ring'];
  scryfallApi.client.defaults.adapter = async (config) => {
    sent = JSON.parse(config.data).identifiers;
    const find = ({ name }) => real.find(n => n === name) || (name.includes(' // ') ? null : real.find(n => n.startsWith(`${name} // `)));
    const data = sent.map(find).filter(Boolean).map((name, i) => ({ id: `00000000-0000-0000-0000-00000000000${i}`, name, set: 'abc', collector_number: String(i), set_name: 'ABC', prices: {}, image_uris: {} }));
    return { status: 200, statusText: 'OK', headers: {}, config, data: { object: 'list', data, not_found: [] } };
  };
  const named = await scryfallApi.bulkFetchByIdentifier([
    { name: 'Fire // Ice', row: 1 }, { name: 'fire', row: 2 }, { name: 'Delver of Secrets // Insectile Aberration', row: 3 },
    { name: 'Bind // Liberate', row: 4 }, { name: 'Bind', row: 5 }, { name: 'Sol Ring', row: 6 },
  ]);
  assert.deepStrictEqual(sent.map(i => i.name), ['Fire', 'Delver of Secrets', 'Bind', 'Sol Ring']);
  assert.deepStrictEqual(named.pairs.map(p => [p.row.row, p.card.name]).sort((a, b) => a[0] - b[0]).map(p => p[0]), [1, 2, 3, 5, 6], 'Bind is not Bind // Liberate');
  console.log('scryfallbulkpairs.test.js OK');
})().catch(error => { console.error(error); process.exitCode = 1; });
