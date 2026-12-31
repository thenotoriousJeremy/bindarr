// Every card a game has, so the search box finds one nobody here has looked at yet.
//
// A source's whole list is fetched the first time a game is searched and again every
// few days, in the background: the search answers from what is here meanwhile. Two
// kinds. Lorcana, Riftbound, Marvel Champions and the TCGplayer games fetch complete
// cards, which their own modules write to card_cache. TCGdex and Scryfall list a card's name (TCGdex its
// number and picture too), and that goes in card_name_list, not card_cache: a row
// there is a card this install uses, whose price is kept up to date (db/searchIndex.js).
//
// pokemontcg.io and pokemontcgapi.com have no such list; a search there is looked up
// (./lookup.js), as it always was.
'use strict';
const db = require('../db');
const games = require('../utils/games');
const languages = require('../utils/languages');
const pokemonProvider = require('../utils/pokemonProvider');
const { parseSqliteUtc } = require('../utils/priceHelpers');
const { isPocketSet } = require('../tcgcsvApi');
const { start, join } = require('../utils/backgroundWork');
const library = require('./library');

const STALE_MS = 3 * 24 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;   // after a failure, so a source that is down is not asked at every keystroke
const RECHECK_MS = 1500;          // while a phone writes a catalogue in a job of its own
const ROWS = 2000;                // written per transaction, so other work gets its turn
const LIST_TIMEOUT = 60 * 1000;
const WAIT_MS = 15 * 1000;        // that a caller who wants the list waits for one on its way

// ---------------------------------------------------------------- the sources

// TCGdex: { id, localId, name, image } of every card in a language, TCG Pocket's
// digital ones included, which are left out here as everywhere.
async function fromTcgdex(code) {
  const tcgdexApi = require('../tcgdexApi');
  const { data } = await tcgdexApi.client.get(`/${code}/cards`, { timeout: LIST_TIMEOUT });
  const cards = (Array.isArray(data) ? data : []).filter(b => b && b.id && b.name).map((brief) => {
    const number = String(brief.localId ?? '');
    const setId = number && String(brief.id).endsWith(`-${number}`) ? String(brief.id).slice(0, -number.length - 1) : String(brief.id).replace(/-[^-]*$/, '');
    if (isPocketSet(setId) || /^P-[A-Z]$/.test(setId)) return null;
    const card = tcgdexApi.normalizeCard({ ...brief, set: { id: setId } }, code);
    return { ref: card.id, name: card.name, printed_name: code === 'en' ? null : card.printed_name, set_id: card.set_id, number: card.number, image_url: card.image_url || null };
  }).filter(Boolean);
  if (code === 'en') {
    const bare = cards.filter(c => !c.image_url);
    const art = await require('../pokemonTcgplayer').englishArt(bare.map(c => ({ ...c, id: c.ref })));
    for (const c of bare) c.image_url = art.get(c.ref) || null;
  }
  const english = require('../englishPictures');
  if (english.borrows(code)) {
    await english.lendPictures(cards, code, () => fromTcgdex('en'));
    await english.fillPictures(code);
  }
  return cards;
}

// Scryfall: every English card name and nothing else. "A-..." is a card rebalanced
// for the online game, and "Sol Ring // Sol Ring" an art card.
async function fromScryfall() {
  const { data } = await require('../scryfallApi').scryGetRetried('/catalog/card-names', { timeout: LIST_TIMEOUT });
  const isCard = (name) => { const [front, back] = name.split(' // '); return !/^A-[A-Z]/.test(name) && front !== back; };
  return ((data && data.data) || []).filter(name => name && isCard(name)).map(name => ({ ref: name, name }));
}

async function cardsHere(game) {
  return (await db.get('SELECT COUNT(*) AS n FROM card_cache WHERE game = ?', [game])).n;
}

// How a game's list is had: `list` returns it, to be written here; `fill` has the
// game's own module write it and returns false while that is still going on.
async function sourceFor(game, code) {
  if (game === 'pokemon') {
    return (await pokemonProvider.providerFor(code)) === pokemonProvider.TCGDEX ? { name: 'tcgdex', list: () => fromTcgdex(code) } : null;
  }
  const { provider } = games.get(game);
  if (provider === 'scryfall') return code === 'en' ? { name: 'scryfall', list: fromScryfall } : null;
  if (provider === 'lorcast') {
    return { name: 'lorcast', fill: async () => { if (!(await require('../lorcastApi').cacheAllCards()).length) throw new Error('UPSTREAM_UNAVAILABLE'); return true; } };
  }
  if (provider === 'riftcodex') return { name: 'riftcodex', fill: async () => { await require('../riftcodexApi').ensureCatalogue(); return true; } };
  if (provider === 'marvelcdb') return { name: 'marvelcdb', fill: async () => { await require('../marvelcdbApi').ensureCatalogue(); return true; } };
  if (provider === 'tcgcsv') {
    return {
      name: 'tcgcsv',
      always: true, // its module knows whether the catalogue is current; asking is one query
      fill: async () => {
        const result = await require('../tcgcsvGameApi').ensureCatalogue(game);
        if (result && result.pending) return false;
        if (!result || !result.version || result.missing) throw new Error('UPSTREAM_UNAVAILABLE');
        return true;
      },
    };
  }
  return null;
}

// ---------------------------------------------------------------- writing one

const FIELDS = ['name', 'printed_name', 'set_id', 'number', 'image_url'];

// Only what changed is written, so a refresh of a list that did not is one read.
async function store(game, language, source, cards) {
  const rows = await db.all(`SELECT ref, ${FIELDS.join(', ')} FROM card_name_list WHERE game = ? AND language = ?`, [game, language]);
  const before = new Map(rows.map(r => [r.ref, r]));
  // A source answering with a fraction of its cards is having a bad day.
  if (!cards.length || cards.length < before.size / 2) throw new Error(`the list has ${cards.length} cards, ${before.size} before`);
  const now = new Set();
  const changed = [];
  for (const c of cards) {
    if (now.has(c.ref)) continue;
    now.add(c.ref);
    const old = before.get(c.ref);
    if (!old || FIELDS.some(k => (old[k] ?? null) !== (c[k] ?? null))) changed.push([c.ref, ...FIELDS.map(k => c[k] ?? null)]);
  }
  for (let i = 0; i < changed.length; i += ROWS) {
    const part = JSON.stringify(changed.slice(i, i + ROWS));
    await db.withTransaction(() => db.run(
      `INSERT INTO card_name_list (game, language, ref, ${FIELDS.join(', ')})
       SELECT ?, ?, ${['ref', ...FIELDS].map((_, at) => `json_extract(value, '$[${at}]')`).join(', ')} FROM json_each(?) WHERE true
       ON CONFLICT(game, language, ref) DO UPDATE SET ${FIELDS.map(k => `${k} = excluded.${k}`).join(', ')}`,
      [game, language, part]
    ));
  }
  const gone = [...before.keys()].filter(ref => !now.has(ref));
  if (gone.length) await db.run('DELETE FROM card_name_list WHERE game = ? AND language = ? AND ref IN (SELECT value FROM json_each(?))', [game, language, JSON.stringify(gone)]);
  await note(game, language, source, { cards: now.size });
  return changed.length + gone.length;
}

// Remember an attempt, and with a card count that it worked.
const note = (game, language, source, { cards = null } = {}) => db.run(
  `INSERT INTO card_name_lists (game, language, source, cards, fetched_at, tried_at)
   VALUES (?, ?, ?, ?, ${cards == null ? 'NULL' : 'CURRENT_TIMESTAMP'}, CURRENT_TIMESTAMP)
   ON CONFLICT(game, language) DO UPDATE SET source = excluded.source, tried_at = excluded.tried_at
     ${cards == null ? '' : ', cards = excluded.cards, fetched_at = excluded.fetched_at'}`,
  [game, language, source, cards || 0]
);

// ---------------------------------------------------------------- one per game and language

const lists = new Map(); // 'game|language' -> { fetchedAt, triedAt, source, job, waiting }

async function read(game, language) {
  const key = `${game}|${language}`;
  if (!lists.has(key)) {
    const row = await db.get('SELECT source, fetched_at, tried_at FROM card_name_lists WHERE game = ? AND language = ?', [game, language]);
    const time = (t) => (t ? parseSqliteUtc(t).getTime() : 0);
    if (!lists.has(key)) lists.set(key, { fetchedAt: time(row?.fetched_at), triedAt: time(row?.tried_at), source: row?.source || null, job: null, waiting: false });
  }
  return lists.get(key);
}

function run(game, language, list, source) {
  list.triedAt = Date.now();
  list.source = source.name;
  const work = async () => {
    if (source.list) {
      const cards = await source.list();
      if (await store(game, language, source.name, cards)) library.forget(game);
    } else {
      const done = await source.fill();
      list.waiting = !done;
      if (!done) return;
      await note(game, language, source.name, { cards: await cardsHere(game) });
    }
    list.fetchedAt = Date.now();
  };
  list.job = start(`card list: ${game}`, work).catch(async (error) => {
    console.warn(`Search: could not fetch the ${games.get(game).short} card list (${source.name}): ${error.message}`);
    list.waiting = false;
    await note(game, language, source.name).catch(() => {});
  }).finally(() => { list.job = null; });
}

// Have the game's list fetched when it is missing or old, without waiting for it.
// Returns how it stands: 'ready', 'loading' (nothing complete here yet), 'failed', or
// 'none' for a source that has no list.
async function ensure(game, code) {
  const language = languages.toName(code);
  const source = await sourceFor(game, languages.toCode(code));
  if (!source) return 'none';
  const list = await read(game, language);
  if (list.source !== source.name) Object.assign(list, { fetchedAt: 0, triedAt: 0 }); // another source since
  const now = Date.now();
  const due = list.waiting ? now - list.triedAt > RECHECK_MS
    : now - list.fetchedAt > STALE_MS && now - list.triedAt > RETRY_MS;
  if (!list.job && (due || (source.always && list.fetchedAt && now - list.triedAt > RETRY_MS))) run(game, language, list, source);
  if (list.fetchedAt) return 'ready';
  return list.job || list.waiting ? 'loading' : 'failed';
}

// The same for a caller that would rather have the list: waits a while for one that is on
// its way.
async function wait(game, code) {
  const state = await ensure(game, code);
  if (state !== 'loading') return state;
  const { job } = await read(game, languages.toName(code));
  if (!job) return state;
  let timer;
  const enough = new Promise((done) => { timer = setTimeout(done, WAIT_MS); });
  await join(Promise.race([job, enough]));
  clearTimeout(timer);
  return ensure(game, code);
}

// For tests: wait for whatever is being fetched.
const settled = () => Promise.all([...lists.values()].map(l => l.job).filter(Boolean));

module.exports = { ensure, wait, settled };
