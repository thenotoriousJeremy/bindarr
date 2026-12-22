// The search box's answers. Always from what is in memory and in the database, so a
// keystroke never waits for a card source; what one would add is ./lookup.js's, and
// an answer says whether that is worth asking for (`asking`).
//
// A line can be read more than one way ("rare candy" is a card and a rarity), so the
// readings of shared/cardFind.mjs are tried in turn and the first that finds a card
// wins. The rest are offered as lines to press (`also`).
'use strict';
const db = require('../db');
const games = require('../utils/games');
const languages = require('../utils/languages');
const fxRates = require('../fxRates');
const { convert } = require('../utils/fx');
const library = require('./library');
const lists = require('./lists');
const lookup = require('./lookup');
const mine = require('./mine');
const match = require('./match');
const { parseLine, sameReading, isForeignScript, fold } = require('../../../shared/cardFind.mjs');

const READINGS = [{}, { filters: true }, { setNumbers: false }, { filters: true, setNumbers: false }];
const { countOf, slice } = match;

// ---------------------------------------------------------------- the question

// The language a line's script belongs to, for the list to look in.
const scriptOf = (line) => (/[\u3040-\u30ff]/.test(line) ? 'ja' : /[\uac00-\ud7af]/.test(line) ? 'ko' : /[\u0400-\u04ff]/.test(line) ? 'ru' : null);

// What every answer needs: the game's cards, what the user has names for, and how
// they read prices.
async function open({ user, game, q = '', lang = 'en', currency = null }) {
  const code = languages.toCode(lang);
  const line = String(q).slice(0, 200);
  const state = await lists.ensure(game, isForeignScript(line) ? scriptOf(line) || code : code);
  const [lib, named, wanted, money, inUse] = await Promise.all([
    library.open(game), mine.named(user.id, game), mine.wanted(user.id, game), match.moneyOf(currency), match.fromSourceInUse(game),
  ]);
  const { index } = lib;
  return {
    user, game, q: line, lang: code, language: languages.toName(code), lib, named, wanted, money, inUse,
    list: { state, cards: lib.rows.length },
    apart: games.get(game).finder === 'names',
    ctx: {
      isWord: index.isWord, isWholeWord: index.isWholeWord, isPhrase: index.isPhrase, sets: lib.sets,
      places: named.places, tags: named.tags, kinds: lib.kinds, rarities: lib.rarities, finishes: games.printingsFor(game),
      years: (y) => (/^\d{4}$/.test(y) ? lib.sets.filter(s => s.date.startsWith(y)).map(s => s.id) : []),
    },
  };
}

// The reading of the line that finds something, or with words put right, or none:
// { hit, fix }. hit.found is 0 when nothing does.
async function understand(ask) {
  const seen = [];
  let first = null;
  for (const options of READINGS) {
    const reading = parseLine(ask.q, ask.ctx, options);
    if (seen.some(r => sameReading(r, reading))) continue;
    seen.push(reading);
    const hit = await match.run(ask, reading);
    if (hit.found) return { hit, fix: null };
    first = first || hit;
  }
  const { reading } = first;
  for (const words of reading.words.length ? ask.lib.index.corrected(reading.words).slice(0, 4) : []) {
    const hit = await match.run(ask, { ...reading, words, chips: [...reading.chips], bad: [...reading.bad] });
    if (hit.found) return { hit, fix: { from: reading.words.join(' '), to: words.join(' '), line: match.reworded(reading, words.join(' ')) } };
  }
  return { hit: first, fix: null };
}

// How the line was read, for the box to show.
const said = ({ reading }) => ({
  words: reading.words,
  chips: reading.chips.map(({ k, val, at, many, v }) => ({ k, val, at, ...(many ? { many } : {}), ...(k === 'grade' ? v : {}) })),
  bad: reading.bad, also: reading.also,
});

// The user's boxes and decks the line names.
async function placesNamed(ask, f) {
  const words = fold(ask.q).split(' ').filter(w => w.length > 1);
  const named = (x) => words.length > 0 && words.every(w => ` ${x.key}`.includes(` ${w}`));
  return mine.sizes(
    ask.named.places.filter(p => f.places.includes(p.id) || named(p)).slice(0, 3),
    ask.named.decks.filter(named).slice(0, 3)
  );
}

// Magic files its tokens, promos and art cards as sets of their own.
const MAGIC_SETS = new Set(['expansion', 'core', 'masters', 'commander', 'draft_innovation', 'starter', 'funny']);
const isRealSet = (game, set) => !set.lang && (game !== 'mtg' || MAGIC_SETS.has(set.series));

// The sets the line names: the one asked for when it asks for nothing else, a lone
// number's, and those that have the words typed, the one called just that first.
function setsNamed(ask, { reading }) {
  const { lib } = ask;
  const chosen = reading.words.length ? [] : reading.chips.filter(c => c.k === 'set').flatMap(c => c.v.ids).map(id => lib.setOf.get(id));
  const line = reading.words.join(' ');
  const called = line.length > 2 && !reading.chips.length ? lib.sets.filter(s => ` ${s.key}`.includes(` ${line}`)) : [];
  const order = (s) => (s.key === line ? 0 : isRealSet(ask.game, s) ? 1 : 2);
  const seen = new Set();
  return [reading.both && lib.setOf.get(reading.both.ids[0]), ...chosen, ...called.sort((a, b) => order(a) - order(b) || b.time - a.time)]
    .filter(s => s && !seen.has(s.id) && seen.add(s.id)).slice(0, 3);
}

// How the words could go on, as lines to press: only names that still find something
// with the rest of the line.
function hintsFor(ask, { reading, names, list, groups, copies }) {
  if (!names) return [];
  let hits = names;
  if (reading.chips.length) {
    const live = new Set(list ? list.map(n => n.entry) : groups.flatMap(g => g.map(r => r.entry)));
    for (const c of copies) live.add(ask.lib.byId.get(c.card_id)?.entry);
    hits = names.filter(n => live.has(n.entry));
  }
  return ask.lib.index.complete(reading.words, hits).map(text => ({ text, line: match.reworded(reading, text) }));
}

// Cards as rows: how many the user has and whether they want it.
async function withMine(ask, cards) {
  const have = await mine.owned(ask.user.id, cards.map(c => c.id));
  return cards.map(card => ({ card, have: have.get(card.id) || 0, want: ask.wanted.get(card.id) || null }));
}

const usdOf = async (currency) => {
  if (!currency || currency === 'USD') return (n) => n;
  const fx = await fxRates.latestRates();
  return (n) => { const usd = convert(n, currency, 'USD', fx); return usd == null ? null : Math.round(usd * 100) / 100; };
};

// The look-ups that would make this answer more complete.
async function toLookUp(ask, hit, { cards = [], name = null, page = 0 } = {}) {
  const { reading, f } = hit;
  if (f.ownOnly || (!reading.words.length && !reading.chips.length)) return [];
  if (ask.game === 'mtg') {
    const asks = reading.chips.some(c => !['fin', 'cond', 'st'].includes(c.k));
    const jobs = asks || page ? lookup.magicLine(reading, ask.lang, await usdOf(ask.money.currency), page || 1) : [];
    if (name && ask.list.state !== 'none') jobs.push(...lookup.printings(name, ask.lang));
    return jobs;
  }
  if (ask.game !== 'pokemon') return [];
  const search = ask.list.state === 'none' || ask.list.state === 'failed' ? await lookup.pokemonSearch(ask, reading, hit.found) : [];
  return [...search, ...lookup.fill(cards)];
}

// ---------------------------------------------------------------- as you type

// find({ user, game, q, lang, currency, have, limit, deep, recent }): the panel under
// the box. `have` rows of the user's own at most and `limit` of the rest; `deep` starts
// the look-ups instead of only saying they would help.
async function find(input) {
  const ask = await open(input);
  if (!ask.q.trim()) return empty(ask, input.recent);
  const { have = 3, limit = 8, deep = false } = input;
  const { hit, fix } = await understand(ask);
  const { reading, f } = hit;

  const stacks = match.stack(hit.copies, ask.lib, hit.names);
  const out = {
    game: ask.game, q: ask.q, ...said(hit), fix, list: ask.list,
    hints: fix ? [] : hintsFor(ask, hit),
    have: { copies: stacks.reduce((n, s) => n + s.qty, 0), cards: new Set(stacks.map(s => s.card_id)).size, rows: [] },
    sets: await match.setRows(ask.lib, ask.user, setsNamed(ask, hit)),
    ...(await placesNamed(ask, f)),
  };

  let shown = [];
  let name = null;
  if (hit.list) {
    // Names on one side, the printings of the first beside them.
    out.names = await nameRows(ask, hit, limit);
    name = hit.list[0]?.entry || null;
    if (name) out.printings = await printingRows(ask, hit, name, { limit });
  } else {
    const top = stacks.slice(0, have);
    out.have.rows = await match.copyRows(ask.lib, top);
    const above = new Set(top.map(s => s.card_id));
    const rows = slice(hit.groups, 0, limit + above.size).filter(r => !above.has(r.id)).slice(0, limit);
    const cards = await match.cardsOf(ask.lib, rows.map(r => r.id));
    out.cards = { total: countOf(hit.groups), more: hit.more, rows: await withMine(ask, cards) };
    shown = [...out.have.rows.map(r => r.card), ...cards];
  }

  const jobs = await toLookUp(ask, hit, { cards: shown, name });
  if (deep) lookup.start(jobs);
  Object.assign(out, lookup.stateOf(jobs));
  const more = ask.game === 'mtg' && !hit.list ? lookup.totalOf(jobs[0]) : null;
  if (out.cards && more > out.cards.total) out.cards.total = more;
  return out;
}

// Nothing typed yet: the newest sets, and the cards the user last picked in this
// browser, as they stand now.
async function empty(ask, recent = []) {
  const { lib } = ask;
  const now = Date.now();
  const newest = lib.sets.filter(s => s.time && s.time <= now && s.total && isRealSet(ask.game, s)).sort((a, b) => b.time - a.time).slice(0, 3);
  const ids = [...new Set(recent)].filter(id => lib.byId.has(id)).slice(0, 3);
  const [sets, cards, copies] = await Promise.all([
    match.setRows(lib, ask.user, newest), match.cardsOf(lib, ids), ids.length ? mine.copies(ask.user.id, ask.game, { ids }) : [],
  ]);
  const own = await match.copyRows(lib, match.stack(copies, lib, null));
  return {
    game: ask.game, q: '', list: ask.list, sets, asking: null, error: null,
    recent: (await withMine(ask, cards)).map(row => ({ ...row, copy: own.find(o => o.card.id === row.card.id) || null })),
  };
}

// ---------------------------------------------------------------- names and printings

async function nameRows(ask, hit, limit) {
  const top = hit.list.slice(0, limit);
  const ids = top.flatMap(n => (n.entry.rows || []).map(r => r.id));
  const have = await mine.owned(ask.user.id, ids);
  return {
    total: hit.list.length,
    rows: top.map(({ entry, rows }) => ({
      name: entry.name,
      // How many there are is known once they have all been fetched.
      printings: entry.lookedAt || !entry.listed ? new Set((entry.rows || []).filter(r => r.lang === ask.language).map(r => r.id)).size || rows.length : null,
      have: (entry.rows || []).reduce((n, r) => n + (have.get(r.id) || 0), 0),
    })),
  };
}

const ORDERS = {
  cheap: (a, b) => (a.price || Infinity) - (b.price || Infinity),
  dear: (a, b) => (b.price || 0) - (a.price || 0),
  new: () => 0,
  old: (a, b) => a.row.date - b.row.date,
};

// The printings of one name that fit the rest of the line, cheapest first unless
// asked otherwise.
async function printingRows(ask, hit, entry, { limit = 8, offset = 0, sort = 'cheap' } = {}) {
  const { f } = hit;
  const rows = [...(hit.list.find(n => n.entry === entry)?.rows || [])].sort(match.inOrder);
  let ordered = rows.map(row => ({ row, price: 0 }));
  if (sort === 'cheap' || sort === 'dear') {
    const priced = await db.all(
      `SELECT cc.id, ${match.priceSql(f)} * ${ask.money.sql} AS price FROM card_cache cc WHERE cc.id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(rows.map(r => r.id))]
    );
    const price = new Map(priced.map(p => [p.id, p.price]));
    ordered = rows.map(row => ({ row, price: price.get(row.id) || 0 }));
  }
  ordered.sort(ORDERS[sort] || ORDERS.cheap); // sorting keeps ties newest first
  const cards = await match.cardsOf(ask.lib, ordered.slice(offset, offset + limit).map(o => o.row.id));
  return { name: entry.name, total: rows.length, all: !!entry.lookedAt || !entry.listed, sort, rows: await withMine(ask, cards) };
}

// printings({ user, game, q, name, ... }): of another name in the list.
async function printings(input) {
  const ask = await open(input);
  const entry = ask.lib.index.get(String(input.name || ''));
  if (!entry) return { printings: null, asking: null, error: null };
  const { hit } = await understand({ ...ask, apart: true });
  // The name may have been picked for a line that has moved on since.
  if (!hit.list) hit.list = [];
  if (!hit.list.some(n => n.entry === entry)) {
    hit.list.push({ entry, rank: 9, rows: match.inLanguage([(entry.rows || []).filter(ask.inUse)], hit.f, ask.language, ask.q).flat() });
  }
  const jobs = await toLookUp(ask, hit, { name: entry });
  if (input.deep) lookup.start(jobs);
  return { printings: await printingRows(ask, hit, entry, input), ...lookup.stateOf(jobs) };
}

// ---------------------------------------------------------------- the results page

const NARROW = ['set', 'rar', 'over', 'under'];
const BANDS = [[0, 5], [5, 50], [50, Infinity]];

// page({ user, game, q, scope, sort, offset, limit, ... }): everything a line finds, a
// page at a time, with what it can be narrowed down to. `scope` is all, mine or wanted.
async function page(input) {
  const ask = await open({ ...input });
  const { scope = 'all', sort = 'best', offset = 0, limit = 60, deep = false } = input;
  const { hit, fix } = await understand({ ...ask, apart: false });
  const { reading, f } = hit;
  const stacks = match.stack(hit.copies, ask.lib, hit.names);

  // The same line without its set, rarity and price, so that the choices beside the
  // results are the ones there would be, each with its count.
  const wider = { ...reading, chips: reading.chips.filter(c => !NARROW.includes(c.k)), bad: [] };
  const wide = wider.chips.length === reading.chips.length || f.ownOnly || (!wider.words.length && !wider.chips.length)
    ? hit : await match.run({ ...ask, apart: false }, wider);
  const details = await detailsOf(ask, wide.groups, f);
  const passes = {
    set: (r) => !f.sets || f.sets.has(r.set),
    rar: (r) => !f.rarities.length || f.rarities.includes(details.get(r.id)?.rarity),
    price: (r) => f.prices.every(({ cmp, amount }) => { const p = details.get(r.id)?.price || 0; return p > 0 && (cmp[0] === '>' ? p > amount : p < amount) || (cmp.length > 1 && p === amount); }),
  };
  const every = wide.groups.flat();
  const wanted = hit.groups.map(g => g.filter(r => ask.wanted.has(r.id))).filter(g => g.length);
  const groups = scope === 'wanted' ? wanted : hit.groups;

  let rows;
  let total;
  let shown;
  if (scope === 'mine') {
    const list = sort === 'best' ? stacks : [...stacks].sort(byStack(sort, ask, await detailsOf(ask, [stacks.map(s => s.row).filter(r => r.id)], f)));
    rows = await match.copyRows(ask.lib, list.slice(offset, offset + limit));
    total = stacks.length;
    shown = rows.map(r => r.card);
  } else {
    const ordered = sort === 'best' ? slice(groups, offset, limit) : groups.flat().sort(byRow(sort, details)).slice(offset, offset + limit);
    shown = await match.cardsOf(ask.lib, ordered.map(r => r.id));
    rows = await withMine(ask, shown);
    total = countOf(groups);
  }

  const jobs = await toLookUp(ask, hit, { cards: shown, page: scope === 'all' ? Math.ceil((offset + limit * 2) / 175) : 0 });
  if (deep) lookup.start(jobs);
  const known = ask.game === 'mtg' ? lookup.totalOf(jobs[0]) || 0 : 0;
  const all = Math.max(countOf(hit.groups), hit.more ? 0 : known);
  return {
    game: ask.game, q: ask.q, ...said(hit), fix, list: ask.list, scope, sort,
    totals: { all, mine: stacks.length, copies: stacks.reduce((n, s) => n + s.qty, 0), wanted: countOf(wanted) },
    total: scope === 'all' ? all : total, more: hit.more, rows,
    sets: await match.setRows(ask.lib, ask.user, setsNamed(ask, hit)),
    facets: {
      sets: tally(every.filter(r => passes.rar(r) && passes.price(r)), r => r.set)
        .map(([id, n]) => ({ id, n, name: ask.lib.setOf.get(id)?.name || id, on: !!f.sets && f.sets.has(id) })),
      rarities: tally(every.filter(r => passes.set(r) && passes.price(r)), r => details.get(r.id)?.rarity)
        .map(([value, n]) => ({ value, n, on: f.rarities.includes(value) })),
      prices: BANDS.map(([from, to]) => ({
        from, to: to === Infinity ? null : to,
        n: every.filter(r => { const p = details.get(r.id)?.price || 0; return passes.set(r) && passes.rar(r) && p > 0 && p >= from && p < to; }).length,
      })),
    },
    ...lookup.stateOf(jobs),
  };
}

// Rarity and price of rows, by id.
async function detailsOf(ask, groups, f) {
  const n = countOf(groups);
  if (!n) return new Map();
  const whole = n > 20000;
  const rows = await db.all(
    `SELECT cc.id, ${match.RARITY} AS rarity, ${match.priceSql(f)} * ${ask.money.sql} AS price
       FROM card_cache cc WHERE ${whole ? 'cc.game = ?' : 'cc.id IN (SELECT value FROM json_each(?))'}`,
    [whole ? ask.game : JSON.stringify(groups.flat().map(r => r.id))]
  );
  return new Map(rows.map(r => [r.id, r]));
}

function tally(rows, of) {
  const n = new Map();
  for (const r of rows) { const v = of(r); if (v) n.set(v, (n.get(v) || 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1]);
}

const nameOf = (r) => r.entry?.name || '';
function byRow(sort, details) {
  const price = (r) => details.get(r.id)?.price || 0;
  if (sort === 'dear') return (a, b) => price(b) - price(a) || match.inOrder(a, b);
  if (sort === 'cheap') return (a, b) => (price(a) || Infinity) - (price(b) || Infinity) || match.inOrder(a, b);
  if (sort === 'name') return (a, b) => (nameOf(a) < nameOf(b) ? -1 : nameOf(a) > nameOf(b) ? 1 : 0) || match.inOrder(a, b);
  return match.inOrder; // newest set first, in the set's order
}
function byStack(sort, ask, details) {
  if (sort === 'added') return (a, b) => b.entries[0] - a.entries[0];
  const rows = byRow(sort, details);
  return (a, b) => rows(a.row, b.row);
}

// ---------------------------------------------------------------- the other games

// How many cards the words find in each of `others`, asked when a game has none.
async function elsewhere({ user, q, others }) {
  const words = fold(q).split(' ').filter(w => w.length > 1).slice(0, 6);
  if (!words.length || !others.length) return [];
  const like = words.map(() => `name LIKE ? ESCAPE '\\'`).join(' AND ');
  const params = words.map(w => `%${w.replace(/[\\%_]/g, '\\$&')}%`);
  const inGames = `game IN (${others.map(() => '?').join(',')})`;
  const rows = await db.all(
    `SELECT game, SUM(n) AS n FROM (
       SELECT game, COUNT(*) AS n FROM card_cache WHERE ${inGames} AND ${like} GROUP BY game
       UNION ALL SELECT game, COUNT(*) FROM card_name_list WHERE ${inGames} AND ${like} GROUP BY game
     ) GROUP BY game`, [...others, ...params, ...others, ...params]
  );
  return rows.filter(r => r.n > 0).map(r => ({ game: r.game, cards: r.n })).sort((a, b) => b.cards - a.cards);
}

module.exports = { find, printings, page, elsewhere };
