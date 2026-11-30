// Live check of the PokeInvest client (src/pokeinvestApi.js) against the real
// API. Not part of `npm test`: it needs a key, and spends ONE of its calls (the
// free key has 1,000 a month).
//
//   POKEINVEST_API_KEY=pk_live_... node test/live/pokeinvest.live.js [tcgplayerProductId]
//
// The id defaults to 146698, the TCGplayer product id in PokeInvest's own docs
// example. The one answer is printed in outline (what the client reads of it), its
// documented shape is asserted, and then every grade and condition Bindarr can
// record is priced from that same answer with no further request, to show what
// the card inspector would store for each. Exits non-zero on the first failure.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const key = (process.env.POKEINVEST_API_KEY || '').trim();
if (!key) { console.error('POKEINVEST_API_KEY is required'); process.exit(2); }
const productId = String(process.argv[2] || process.env.POKEINVEST_TCGPLAYER_ID || '146698').trim();

// Nothing here should open a database (no currency is converted), but should it,
// it must not be the dev database.
const tmpDb = path.join(os.tmpdir(), `bindarr-live-pokeinvest-${process.pid}.db`);
process.env.DB_PATH = tmpDb;

const pokeinvestApi = require('../../src/pokeinvestApi');

async function main() {
  // The one request, through the client the app uses (its User-Agent and metrics).
  const started = Date.now();
  const res = await pokeinvestApi.client.get(`/api/prices/${productId}`, { headers: { 'X-API-Key': key } });
  const card = res.data;
  console.log(`GET /api/prices/${productId} -> ${res.status} in ${Date.now() - started} ms`);
  for (const h of ['x-ratelimit-remaining', 'x-ratelimit-limit', 'x-quota-remaining', 'x-quota-limit']) {
    if (res.headers?.[h] != null) console.log(`  ${h}: ${res.headers[h]}`);
  }

  assert.ok(card && typeof card === 'object' && !Array.isArray(card), 'the answer is a JSON object');
  console.log(`  top-level fields: ${Object.keys(card).join(', ')}`);
  console.log(`  name: ${card.name} | set: ${card.set_name} | pokeinvest_id: ${card.pokeinvest_id} | tcgplayer_id: ${JSON.stringify(card.tcgplayer_id)} | currency: ${card.currency}`);
  assert.ok(Array.isArray(card.graded), '`graded` is a list');
  assert.ok(card.ungraded === null || typeof card.ungraded === 'object', '`ungraded` is an object or null');
  assert.ok(card.tcgplayer_id == null || String(card.tcgplayer_id) === productId,
    `the answer is for TCGplayer product ${productId}, not ${card.tcgplayer_id} (the number was read as a PokeInvest id)`);

  console.log(`  graded (${card.graded.length}):`);
  for (const g of card.graded) {
    assert.ok('grader' in g && 'grade' in g && 'median_usd' in g && 'sales' in g, `graded entry fields: ${Object.keys(g).join(', ')}`);
    console.log(`    ${JSON.stringify(g.grader)} ${JSON.stringify(g.grade)}: $${g.median_usd} from ${g.sales} sales over ${g.window_days} days`);
  }
  if (card.ungraded) {
    const u = card.ungraded;
    console.log(`  ungraded: $${u.median_usd} from ${u.sales} sales over ${u.window_days} days`);
    console.log(`  ungraded.by_condition: ${u.by_condition ? Object.entries(u.by_condition).map(([k, v]) => `${k} $${v?.median_usd} (${v?.sales})`).join(', ') : JSON.stringify(u.by_condition)}`);
  }

  // Every grade and condition Bindarr records, priced from that one answer.
  const realGet = pokeinvestApi.client.get;
  pokeinvestApi.client.get = async () => ({ data: card });
  try {
    const ask = (args) => pokeinvestApi.fetchPokeInvestPrice({ game: 'pokemon', tcgPlayerId: productId, apiKey: key, ...args })
      .then(r => `$${r.price} (${r.basis})`, e => `refused ${e.status}: ${e.message}`);
    console.log('  what the card inspector would store:');
    for (const grader of pokeinvestApi.GRADERS) {
      for (const grade of [10, 9.5, 9, 8]) console.log(`    ${grader} ${grade}: ${await ask({ grader, grade })}`);
    }
    for (const condition of Object.keys(pokeinvestApi.CONDITION_KEYS)) {
      console.log(`    Raw, ${condition}: ${await ask({ grader: 'Raw', condition })}`);
    }
  } finally {
    pokeinvestApi.client.get = realGet;
  }
  console.log('PASS: pokeinvest.live.js (1 call spent)');
}

main()
  .catch((err) => {
    const status = err.response?.status;
    console.error(status ? `FAIL: HTTP ${status} ${JSON.stringify(err.response.data)?.slice(0, 300)}` : `FAIL: ${err.stack || err.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmpDb + s); } catch { /* never made */ } }
  });
