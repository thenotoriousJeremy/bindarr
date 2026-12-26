// What only a card source can say, asked in the background: an answer is never held up
// for one. ./answer.js plans the look-ups that would make an answer more complete; the
// client asks for them once the user stops typing, and then asks its question again
// until they are in. Each is made once and remembered for a while, so going back to a
// line costs nothing.
//
//   - A Pokémon card known from TCGdex's list has no price, rarity or set yet: the few
//     on screen are filled in.
//   - Scryfall lists Magic's names only: the printings of the name being looked at, a
//     picture for the others on screen, and for a line with filters ("bolt m10",
//     "t:goblin c:r") the cards that fit it. Some filters (f:modern) only it can answer:
//     which cards it named is remembered with the look-up.
//   - A Pokémon source without a list (pokemontcg.io, pokemontcgapi.com): the search.
'use strict';
const db = require('../db');
const cardApi = require('../utils/cardApi');
const languages = require('../utils/languages');
const pokemonProvider = require('../utils/pokemonProvider');
const { cacheNormalizedCards } = require('../utils/cardCache');
const { start: inBackground } = require('../utils/backgroundWork');

const KEEP_MS = 10 * 60 * 1000;
const FAILED_MS = 45 * 1000;
const PRINTINGS_MS = 3 * 24 * 60 * 60 * 1000; // as long as a cached price is taken as it is
const AT_ONCE = 6;
const RUNNING_MOST = 40;
const PAGE = 175;                             // Scryfall's own

const asked = new Map(); // key -> { state: 'running' | 'done' | 'failed', at, total, code, of, ids }

const fresh = (rec) => rec && (rec.state === 'running' || Date.now() - rec.at < (rec.state === 'failed' ? FAILED_MS : KEEP_MS));

// The provider's error as the code the UI has words for.
function codeOf(error) {
  if (error && error.name === 'QuerySyntaxError') return { code: error.code, params: error.params || {} };
  return { code: /^[A-Z_]+$/.test(error?.message || '') ? error.message : 'UPSTREAM_UNAVAILABLE', params: {} };
}

// Its slot first, then its turn at the phone's database (inBackground): a look-up that
// waited for a slot while it held that turn would keep it from the ones that need it back
// to finish, and give up their slots.
let free = AT_ONCE;
const queue = [];
async function turn(fn) {
  if (free > 0) free--; else await new Promise(resolve => queue.push(resolve));
  try { return await fn(); } finally { if (queue.length) queue.shift()(); else free++; }
}

function start(jobs) {
  for (const job of jobs) {
    if (fresh(asked.get(job.key))) continue;
    if ([...asked.values()].filter(r => r.state === 'running').length >= RUNNING_MOST) return;
    const rec = { state: 'running', at: Date.now(), total: null, code: null, of: job.of, ids: null };
    asked.set(job.key, rec);
    turn(() => inBackground(`look-up: ${job.key.slice(0, 40)}`, job.run)).then(
      (found) => { rec.state = 'done'; rec.total = found?.total ?? null; rec.ids = found?.ids || null; },
      (error) => { rec.state = 'failed'; Object.assign(rec, codeOf(error)); console.warn(`Search look-up failed (${job.key.slice(0, 80)}): ${error.message}`); }
    ).finally(() => { rec.at = Date.now(); });
  }
  if (asked.size > 3000) for (const [key, rec] of asked) if (!fresh(rec)) asked.delete(key);
}

// How a set of look-ups stands: 'running', 'open' (some not made yet) or null, and
// what went wrong with any that failed.
function stateOf(jobs) {
  const recs = jobs.map(j => asked.get(j.key));
  const failed = recs.find(r => fresh(r) && r.state === 'failed');
  return {
    asking: recs.some(r => r && r.state === 'running') ? 'running' : recs.some(r => !fresh(r)) ? 'open' : null,
    error: failed ? { code: failed.code, params: failed.params } : null,
  };
}
const totalOf = (job) => { const rec = job && asked.get(job.key); return fresh(rec) ? rec.total : null; };

// The cards Scryfall named for a line so far, in whatever order or number: `asked` once
// it has answered at all, `whole` when that was all of them.
function fitting(reading, lang, usd) {
  const of = lineOf(reading, lang, usd);
  const recs = [...asked.values()].filter(r => of && r.of === of && fresh(r));
  const done = recs.filter(r => r.ids);
  return {
    ids: done.flatMap(r => r.ids), whole: done.some(r => r.total == null || r.ids.length >= r.total),
    asked: !of || recs.some(r => r.state !== 'running'),
  };
}

// ---------------------------------------------------------------- the look-ups

// Everything about cards the list only names. `cards` are the ones on screen.
const fill = (cards) => cards.filter(c => c.incomplete && cardApi.isTcgdexId(c.id)).map(card => ({
  key: `card|${card.id}`,
  run: async () => {
    const known = await db.get('SELECT id FROM card_cache WHERE id = ?', [card.id]);
    if (!known && !(await cardApi.getCardById(card.id))) throw new Error('UPSTREAM_UNAVAILABLE');
    await cardApi.hydrate(card.id); // also art, where TCGdex has none
  },
}));

// Every printing of one Magic name.
function printings(entry, lang) {
  if (entry.lookedAt && Date.now() - entry.lookedAt < PRINTINGS_MS) return [];
  const code = languages.toCode(lang);
  const name = entry.ref || entry.name;
  return [{
    key: `name|${code}|${name}`,
    run: async () => {
      const { cards } = await require('../scryfallApi').searchCards({ name, allPrints: true, lang: code, scope: 'internet' });
      if (!cards.length) throw new Error('UPSTREAM_UNAVAILABLE');
      if (code !== 'en') return;
      entry.lookedAt = Date.now();
      await db.run(`UPDATE card_name_list SET looked_at = CURRENT_TIMESTAMP WHERE game = 'mtg' AND language = 'English' AND ref = ?`, [name]);
    },
  }];
}

// A picture for each Magic name nothing is known of yet: one question for all of them.
function pictures(entries) {
  const names = entries.filter(e => e.listed && !e.rows?.length).map(e => e.ref);
  if (!names.length) return [];
  return [{
    key: `pictures|${names.join('|')}`,
    run: async () => {
      const { cards } = await require('../scryfallApi').bulkFetchByIdentifier(names.map(name => ({ name })));
      await cacheNormalizedCards(cards, 'mtg');
    },
  }];
}

const COLORS = { White: 'c:w', Blue: 'c:u', Black: 'c:b', Red: 'c:r', Green: 'c:g', '': 'c=c', '*': 'c:m' };
const either = (list) => (list.length > 1 ? `(${list.join(' or ')})` : list[0]);

// A Magic line in Scryfall's own words, or null when it is not a question for it.
// `usd` turns a typed amount into dollars.
function scryfallQuery(reading, usd) {
  const parts = [];
  const of = (k) => reading.chips.filter(c => c.k === k);
  for (const at of new Set(reading.wordAt)) {
    const said = reading.src[at].replace(/["()]/g, '').trim();
    if (said) parts.push(reading.exact ? `!"${said}"` : /^[\p{L}\p{N}]+$/u.test(said) ? said : `"${said}"`);
  }
  const sets = [...new Set(of('set').flatMap(c => c.v.ids))];
  if (sets.length > 12) return null;
  if (sets.length) parts.push(either(sets.map(s => `set:${s}`)));
  const number = (v) => v.replace(/[^\p{L}\p{N}★-]/gu, '');
  if (of('no').length) parts.push(either(of('no').map(c => (c.inSet ? `(${either(c.inSet.ids.map(s => `set:${s}`))} cn:${number(c.inSet.v)})` : `cn:${number(c.v)}`))));
  for (const c of of('year')) parts.push(`year:${c.val}`);
  for (const c of of('kind')) if (COLORS[c.v]) parts.push(COLORS[c.v]);
  if (of('rar').length) parts.push(either(of('rar').map(c => `r:${c.v[0].toLowerCase()}`)));
  for (const c of [...of('over'), ...of('under')]) {
    const amount = usd(c.v);
    if (amount != null) parts.push(`usd${c.k === 'over' ? '>' : '<'}${c.equal ? '=' : ''}${amount}`);
  }
  for (const c of of('syntax')) parts.push(/\s(?:or|and)\s/i.test(c.v) ? `(${c.v})` : c.v);
  return parts.length ? parts.join(' ') : null;
}

// The order Scryfall sends a page of results in, so that the first pages are the ones
// the order asked for begins with.
const ORDER = {
  best: 'order:released', new: 'order:released', name: 'order:name', cheap: 'order:usd direction:asc', dear: 'order:usd direction:desc',
};

const codeFor = (reading, lang) => { const chosen = reading.chips.find(c => c.k === 'lang'); return languages.toCode(chosen ? chosen.v[0] : lang); };
function lineOf(reading, lang, usd) {
  const line = scryfallQuery(reading, usd);
  return line && `${codeFor(reading, lang)}|${line}`;
}

// The cards that fit a Magic line with filters, as many pages of them as are looked at:
// every printing, or with `once` one of each card, the most played first.
function magicLine(reading, lang, usd, { upTo = 1, sort = 'best', once = false } = {}) {
  const line = scryfallQuery(reading, usd);
  if (!line) return [];
  const query = `${line}${/\border:/.test(line) ? '' : ` ${once && sort === 'best' ? 'order:edhrec' : ORDER[sort] || ORDER.best}`}${once && !/\bunique:/.test(line) ? ' unique:cards' : ''}`;
  const code = codeFor(reading, lang);
  const page = (n) => ({
    key: `line|${code}|${n}|${query}`,
    of: `${code}|${line}`,
    run: async () => {
      const syntax = await require('../utils/scryfallSyntax').forSearch(query);
      if (!syntax) return null;
      const { cards, total } = await require('../scryfallApi').searchCards({ syntax, lang: code, scope: 'internet', page: n, limit: PAGE });
      return { total, ids: cards.map(c => c.id) };
    },
  });
  const first = page(1);
  const pages = Math.min(Math.max(1, upTo), Math.ceil((totalOf(first) || 1) / PAGE));
  return Array.from({ length: pages }, (_, i) => page(i + 1));
}

// A search at a Pokémon source that has no list to have fetched.
async function pokemonSearch(ask, reading, found) {
  const provider = await pokemonProvider.providerFor(ask.lang);
  // pokemontcgapi.com charges for each search: only for a card that is not here.
  if (provider === pokemonProvider.POKEMONTCGAPI && found > 2) return [];
  const name = [...new Set(reading.wordAt)].map(at => reading.src[at]).join(' ').replace(/"/g, '');
  const number = reading.chips.find(c => c.k === 'no')?.v || '';
  const sets = reading.chips.filter(c => c.k === 'set').flatMap(c => c.v.ids);
  if ((!name && !sets.length) || sets.length > 5) return [];
  return [{
    key: `search|${provider}|${ask.lang}|${name}|${sets.join(',')}|${number}`,
    run: async () => {
      const api = await cardApi.apiForGame('pokemon', ask.lang);
      return { total: (await api.searchCards({ name, number, set: sets.join(','), scope: 'internet', lang: ask.lang, apiKey: ask.user.tcg_api_key, page: 1, limit: 60 })).total };
    },
  }];
}

// For tests: forget what was asked, or wait for it.
const reset = () => asked.clear();
const settled = async () => { while ([...asked.values()].some(r => r.state === 'running')) await new Promise(r => setTimeout(r, 5)); };

module.exports = { PAGE, start, stateOf, totalOf, fitting, fill, printings, pictures, magicLine, pokemonSearch, scryfallQuery, reset, settled };
