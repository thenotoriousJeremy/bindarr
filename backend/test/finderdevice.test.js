// The search box inside the phone app: the same route on the on-device database, where
// background work takes turns with requests (src/embedded/units.js). A search must be
// answered while a card list is still on its way, and find its cards once it is in.
const assert = require('assert');
const { loadEmbedded, gate } = require('./deviceHarness');

const { embedded, db, cleanup } = loadEmbedded('finderdevice');

// Answered under axios, not in its place: axios is where a job's turn is let go.
const list = gate();
require('../src/tcgdexApi').client.defaults.adapter = async (config) => {
  if (config.url !== '/en/cards') throw new Error(`not in this test: ${config.url}`);
  await list.promise;
  return { status: 200, statusText: 'OK', headers: {}, config, request: {}, data: [
    { id: 'base1-4', localId: '4', name: 'Charizard', image: 'https://img.test/4' },
    { id: 'sv03.5-006', localId: '006', name: 'Charizard ex', image: 'https://img.test/6' },
  ] };
};

async function main() {
  const { token } = await embedded.start({ background: false });
  const call = async (method, url, body) => {
    const res = await embedded.handle({ method, url, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, json: JSON.parse(res.body) };
  };
  const find = async (q) => {
    const res = await call('GET', `/api/find?game=pokemon&lang=en&q=${encodeURIComponent(q)}`);
    assert.strictEqual(res.status, 200, JSON.stringify(res.json));
    return res.json;
  };

  let r = await find('charizard');
  assert.deepStrictEqual([r.list.state, r.cards.total], ['loading', 0], 'answered while the list is on its way');
  assert.strictEqual((await call('GET', '/api/notes')).status, 200, 'and so is everything else');
  list.open();
  for (let i = 0; i < 200 && r.list.state === 'loading'; i++) { await new Promise(done => setTimeout(done, 10)); r = await find('charizard'); }
  assert.deepStrictEqual([r.list.state, r.cards.rows.map(x => x.card.name)], ['ready', ['Charizard', 'Charizard ex']]);
  assert.strictEqual((await call('GET', '/api/find/all?game=pokemon&q=charizard')).json.total, 2);
  assert.strictEqual((await call('GET', '/api/find/elsewhere?games=mtg&q=charizard')).json.games.length, 0);
  assert.deepStrictEqual((await call('GET', '/api/find/every?games=pokemon,mtg&q=charizard')).json.answers.map(a => a.game), ['pokemon', 'mtg']);
}

// A wait that never ends would let the process stop quietly, with exit code 0.
const stuck = setTimeout(() => { console.error('the search never answered'); process.exit(1); }, 60000);
main().finally(cleanup).then(
  () => { clearTimeout(stuck); console.log('Search in device mode check passed'); },
  (error) => { clearTimeout(stuck); console.error(error); process.exitCode = 1; }
);
