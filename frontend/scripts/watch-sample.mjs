// Makes ios/App/BindarrWatch/Sample.json: what the phone's demo sends the Apple Watch
// app, for the watch simulator and the App Store pictures. Only debug builds have it.
//
//   node scripts/watch-sample.mjs     (from frontend/, after `npm ci` in backend/)
//
// Run by hand when the demo's cards or the snapshot (src/utils/watchLink.js) change.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { displayPrice } from '../src/utils/convertPrice.js';
import { translate } from '../src/utils/translate.js';
import { watchSnapshot } from '../src/utils/watchLink.js';

const require = createRequire(import.meta.url);
const { embedded, cleanup } = require('../../backend/test/deviceHarness').loadEmbedded('watchsample');
const { token } = await embedded.start({ background: false, demo: true });
const read = async (url) => {
  const res = await embedded.handle({ method: 'GET', url, headers: { Authorization: `Bearer ${token}` } });
  if (res.status !== 200) throw new Error(`${url} answered ${res.status}: ${res.body}`);
  return JSON.parse(res.body);
};

const en = JSON.parse(readFileSync(new URL('../src/locales/en.json', import.meta.url), 'utf8'));
const { list } = await read('/api/lists/default');
const snapshot = watchSnapshot({
  games: await read('/api/stats/games?currency=USD'),
  history: await read('/api/stats/history?detail=1&period=30d&currency=USD'),
  list: await read(`/api/lists/${list.id}`),
}, { show: (amount, from) => displayPrice(amount, from, 'USD', null), t: (key, vars) => translate(en, en, 'en', key, vars) });

writeFileSync(new URL('../ios/App/BindarrWatch/Sample.json', import.meta.url), `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(`Sample.json: ${snapshot.value}, ${snapshot.cardsText}, ${snapshot.wishlist.length} on the wishlist`);
await embedded.stop();
await cleanup();
process.exit(0);
