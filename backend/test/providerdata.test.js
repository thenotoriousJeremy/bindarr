// What the card providers leave in the database and on the line: how old a cached card is
// in any time zone, a row whose lists are damaged, and a bulk download that stalls.
process.env.TZ = 'America/Los_Angeles';   // before the first Date
const path = require('path');
const os = require('os');
const fs = require('fs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindarr-providerdata-'));
process.env.DB_PATH = path.join(dir, 'test.db');

const assert = require('assert');
const { gzipSync } = require('zlib');
const db = require('../src/db');
const { ageMs, parseCardRow } = require('../src/utils/priceHelpers');
const scryfallApi = require('../src/scryfallApi');
const { streamCards } = require('../src/scryfallBulk');

const HOUR = 3600 * 1000;
const sqlTime = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);

async function main() {
  assert.ok(Math.abs(ageMs(sqlTime(Date.now() - 5 * HOUR)) - 5 * HOUR) < 2000, 'five hours, also west of Greenwich');
  assert.ok(Math.abs(ageMs(new Date(Date.now() - HOUR).toISOString()) - HOUR) < 2000);
  assert.deepStrictEqual([ageMs(null), ageMs('')], [Infinity, Infinity]);

  const row = parseCardRow({ id: 'x', subtypes: 'null', types: '{"a":1}', color_identity: '["R"', keywords: 'nonsense' });
  assert.deepStrictEqual([row.subtypes, row.types, row.color_identity, row.keywords], [[], [], [], []]);
  assert.deepStrictEqual(parseCardRow({ types: '["Fire"]' }).types, ['Fire']);

  scryfallApi.client.defaults.adapter = async (config) => ({
    status: 200, statusText: 'OK', headers: {}, config,
    data: { data: [{ type: 'default_cards', jsonl_download_uri: 'https://data.example/cards.jsonl.gz' }] },
  });
  const file = gzipSync(['{"id":1}', '{"id":2}', '{"id":3}'].join('\n'));
  let stall = false;
  const { fetch } = globalThis;
  globalThis.fetch = async (url, { signal }) => new Response(new ReadableStream({
    start(line) {
      signal.addEventListener('abort', () => line.error(signal.reason));
      line.enqueue(new Uint8Array(file.subarray(0, 12)));
      if (!stall) { line.enqueue(new Uint8Array(file.subarray(12))); line.close(); }
    },
  }));
  try {
    const got = [];
    // Slower over its cards than the line may be silent: that is no stall.
    const { cards } = await streamCards('default_cards', async (card) => { got.push(card.id); await new Promise(r => setTimeout(r, 120)); }, { idleMs: 100 });
    assert.deepStrictEqual([cards, got], [3, [1, 2, 3]]);
    assert.strictEqual((await streamCards('default_cards', () => false, { idleMs: 100 })).cards, 1, 'and it may stop early');
    stall = true;
    await assert.rejects(streamCards('default_cards', () => {}, { idleMs: 100 }), /sent nothing/);
    const cancel = new AbortController();
    setTimeout(() => cancel.abort(new Error('cancelled')), 50);
    await assert.rejects(streamCards('default_cards', () => {}, { signal: cancel.signal, idleMs: 5000 }), /cancelled/);
  } finally { globalThis.fetch = fetch; }
  console.log('providerdata.test.js OK');
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => db.dbConnection.close(() => fs.rmSync(dir, { recursive: true, force: true })));
