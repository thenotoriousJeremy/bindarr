// One reading of a typed line (shared/cardFind.mjs parseLine) turned into cards: which
// of the game's cards it means, which of the user's copies, and the rows that show
// them. ./answer.js decides which reading to use and what goes in an answer.
'use strict';
const db = require('../db');
const fxRates = require('../fxRates');
const languages = require('../utils/languages');
const pokemonProvider = require('../utils/pokemonProvider');
const { briefFields } = require('../utils/cardBrief');
const { rateFor } = require('../utils/fx');
const { parseCardRow, copyValue, valuationOf } = require('../utils/priceHelpers');
const library = require('./library');
const lookup = require('./lookup');
const mine = require('./mine');
const { compareNumbers, isForeignScript } = require('../../../shared/cardFind.mjs');
const { parseQuery, compileFilter, asksPrinting, splitDirectives } = require('../../../shared/scryfallQuery.mjs');

const TESTED = 4000; // cards a typed filter (t:goblin) is tried on for one answer
const CONDITIONS = ['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'];
const PRICE_COLUMN = {
  Normal: 'price_normal', Holofoil: 'price_holofoil', 'Reverse Holofoil': 'price_reverse_holofoil',
  '1st Edition': 'price_1st_edition', Etched: 'price_etched',
};
// A card cached from a set's list is stored as Common until its details are known.
const RARITY = `(CASE WHEN cc.game = 'pokemon' AND COALESCE(cc.supertype, '') = '' AND cc.rarity = 'Common' THEN NULL ELSE cc.rarity END)`;
const marks = (list) => list.map(() => '?').join(',');
const inOrder = (a, b) => b.date - a.date || (a.set < b.set ? -1 : a.set > b.set ? 1 : 0) || compareNumbers(a.no, b.no);

// ---------------------------------------------------------------- the filters

// A reading's chips as what the queries need.
function filtersOf(reading) {
  const chips = (k) => reading.chips.filter(c => c.k === k);
  const ids = (k) => { const list = chips(k); return list.length ? new Set(list.flatMap(c => c.v.ids)) : null; };
  const states = chips('st').map(c => c.v);
  const f = {
    sets: ids('set'), years: ids('year'), numbers: chips('no'),
    languages: chips('lang').flatMap(c => c.v), kinds: chips('kind').map(c => c.v), rarities: chips('rar').flatMap(c => c.v),
    prices: [...chips('over'), ...chips('under')].map(c => ({ cmp: `${c.k === 'over' ? '>' : '<'}${c.equal ? '=' : ''}`, amount: c.v })),
    printing: chips('fin').map(c => c.v), condition: chips('cond').map(c => c.v), grade: chips('grade').map(c => c.v),
    states, places: chips('loc').flatMap(c => c.v), tags: chips('tag').flatMap(c => c.v), typed: chips('syntax'),
  };
  // Only a card somebody has can be in a box, tagged, graded or up for trade.
  f.ownOnly = states.some(s => ['mine', 'trade', 'fav', 'dupes'].includes(s)) || !!(f.places.length || f.tags.length || f.grade.length);
  f.ofCard = !!(f.kinds.length || f.rarities.length || f.prices.length);
  // About one printing of a card, not about the card whichever printing it is.
  f.ofPrinting = !!(f.sets || f.years || f.numbers.length || f.languages.length || f.prices.length || states.length);
  return f;
}

// Filters the cards here cannot answer though Scryfall can: f:modern, otag:removal,
// o:/^draw/. The parsed filter, or null when it is not one of those.
const NOT_HERE = ['unsupportedKeyword', 'unsupportedValue', 'regexUnsupported'];
function forScryfall(ask, chip, error) {
  if (ask.game !== 'mtg' || ask.ownOnly || !NOT_HERE.includes(error.code)) return null;
  try { return parseQuery(chip.v); } catch { return null; }
}

// The typed filters as tests: `copy` for the user's copies, `card` for a card nobody
// has to own; `source` are those Scryfall has to be asked about. One that cannot be
// read goes with the other mistakes, and the rest of the line still counts.
function compileTyped(ask, reading, f) {
  const out = { copy: [], card: [], source: [] };
  const refuse = (chip, e) => {
    if (!e) return;
    reading.bad.push({ text: chip.val, at: chip.at, code: e.code, params: e.params || {} });
    reading.chips.splice(reading.chips.indexOf(chip), 1);
  };
  for (const chip of f.typed) {
    try {
      const query = parseQuery(chip.v, { collection: true });
      out.copy.push(compileFilter(query, { languages: languages.LANGUAGES, collection: true }));
      f.ofPrinting = f.ofPrinting || asksPrinting(query);
      // How they are listed (order:cmc, unique:art) is for Scryfall to do too.
      if (ask.game === 'mtg' && !ask.ownOnly && splitDirectives(chip.v).directives.length) out.source.push({ chip, e: null });
    } catch (e) {
      if (e.name !== 'QuerySyntaxError') throw e;
      const query = forScryfall(ask, chip, e);
      if (query) {
        out.source.push({ chip, e });
        f.ofPrinting = f.ofPrinting || asksPrinting(query);
      } else refuse(chip, e);
      continue;
    }
    // qty>=4, tag:grail, paid>5: about a copy, so no card has it.
    try { out.card.push(compileFilter(chip.v, { languages: languages.LANGUAGES })); } catch { f.ownOnly = true; }
  }
  // It cannot see what somebody has, and its answer is too long to compare with.
  if (f.ownOnly) for (const { chip, e } of out.source.splice(0)) refuse(chip, e);
  f.ordered = out.source.some(s => !s.e);
  return out;
}

// Prices are stored in the currency their source quotes. `sql` turns one into the
// currency the user reads prices in, which is what they typed the amount in.
async function moneyOf(currency) {
  const fx = currency ? await fxRates.latestRates() : null;
  const to = fx && rateFor(fx, currency);
  if (!to) return { sql: '1', currency: null };
  const rate = (from) => { const r = rateFor(fx, from); return r ? Number(to / r) : 1; };
  return { sql: `(CASE cc.price_currency WHEN 'EUR' THEN ${rate('EUR')} ELSE ${rate('USD')} END)`, currency };
}

// The price of the finish asked for, else the card's own.
const priceSql = (f) => {
  const column = PRICE_COLUMN[f.printing[0]];
  return column ? `COALESCE(NULLIF(cc.${column}, 0), cc.price_trend)` : 'cc.price_trend';
};

// Kind, rarity and price as SQL on card_cache (cc), for cards; with `copies`, for the
// cards of the user's copies, whose price is a matter of each copy instead.
function cardSql(game, f, money, copies = false) {
  const parts = [];
  if (f.rarities.length) parts.push({ sql: `${RARITY} IN (${marks(f.rarities)})`, params: f.rarities });
  if (f.kinds.length) {
    const kinds = f.kinds.map(v => (v === '' ? { sql: `COALESCE(cc.types, '[]') IN ('', '[]')`, params: [] }
      : v === '*' ? { sql: `cc.types LIKE '%,%'`, params: [] }
        : { sql: `cc.types LIKE ?`, params: [`%${JSON.stringify(v)}%`] }));
    // A Pokémon has one type, so two asked for mean either; a Magic card can be both.
    parts.push({ sql: `(${kinds.map(k => k.sql).join(game === 'pokemon' ? ' OR ' : ' AND ')})`, params: kinds.flatMap(k => k.params) });
  }
  if (!copies && f.prices.length) {
    const price = priceSql(f);
    for (const p of f.prices) parts.push({ sql: `(${price} > 0 AND ${price} * ${money.sql} ${p.cmp} ?)`, params: [p.amount] });
  }
  return parts.length ? { sql: parts.map(p => p.sql).join(' AND '), params: parts.flatMap(p => p.params) } : null;
}

// ---------------------------------------------------------------- the cards

// Rows by how well their name fits, each group its own list. `strict` is how a
// number is taken: with the set's size after its slash, as typed, or as the start of
// a longer one still being typed.
function gather(lib, names, f, strict) {
  const wants = f.numbers;
  const number = !wants.length ? null : (row) => wants.some(c => {
    if (strict === 'start') return row.key.startsWith(c.v) || (row.tail && row.tail.startsWith(c.v));
    if (c.inSet && row.key === c.inSet.v && c.inSet.ids.includes(row.set)) return true;
    if (row.key !== c.v && row.tail !== c.v) return false;
    if (strict !== 'of' || c.of == null) return true;
    return library.isOfSize(lib, row, c.of);
  });
  const fits = (row) => (!f.sets || f.sets.has(row.set)) && (!f.years || f.years.has(row.set)) && (!number || number(row));
  const groups = [];
  if (!names) groups[0] = lib.rows.filter(fits);
  else for (const { entry, rank } of names) for (const row of entry.rows || []) if (fits(row)) (groups[rank] || (groups[rank] = [])).push(row);
  return groups.filter(g => g && g.length);
}

// The strictest way a line's numbers find a card: `all` that finds any, for the user's own
// copies, and `shown` that finds one of a source in use, for the cards nobody has to own.
// `asPrinted`: those have the size typed after every number.
function gatherBest(lib, names, f, inUse) {
  const used = (groups) => groups.map(g => g.filter(inUse)).filter(g => g.length);
  if (!f.numbers.length) { const all = gather(lib, names, f); return { all, shown: used(all), asPrinted: false }; }
  let all = [];
  for (const strict of [...(f.numbers.some(c => c.of != null) ? ['of'] : []), 'exact', 'start']) {
    const groups = gather(lib, names, f, strict);
    if (!all.length) all = groups;
    const shown = used(groups);
    if (shown.length) return { all, shown, asPrinted: strict === 'of' && f.numbers.every(c => c.of != null) };
  }
  return { all, shown: [], asPrinted: false };
}

// The cards a reading names outright, none for a number that only starts like one: what a
// line of an imported list can be, which nobody is still typing.
function named(lib, reading) {
  const f = filtersOf(reading);
  const names = reading.words.length ? lib.index.match(reading.words, reading.exact) : null;
  if (names && !names.length) return [];
  for (const strict of ['of', 'exact']) {
    const groups = gather(lib, names, f, strict);
    if (groups.length) return groups.flat();
  }
  return [];
}

const countOf = (groups) => groups.reduce((n, g) => n + g.length, 0);

// The rows from `offset` on, sorting no more groups than that takes.
function slice(groups, offset, limit, order = inOrder) {
  const out = [];
  let before = 0;
  for (const g of groups) {
    if (before + g.length > offset && out.length < limit) {
      if (!g.sorted) { g.sort(order); g.sorted = true; }
      out.push(...g.slice(Math.max(0, offset - before), Math.max(0, offset - before) + limit - out.length));
    }
    before += g.length;
  }
  return out;
}

// Which cards of a game this install shows today: a Pokémon card is one of the source
// in use, so a set does not come up twice after a change of source.
async function fromSourceInUse(game) {
  if (game !== 'pokemon') return () => true;
  const setting = await pokemonProvider.configured();
  const byLanguage = new Map();
  return (row) => {
    let source = byLanguage.get(row.lang);
    if (!source) byLanguage.set(row.lang, source = pokemonProvider.decide(setting, row.lang));
    if (source === pokemonProvider.TCGDEX) return row.id.startsWith('tcgdex-') || row.id.startsWith('tcgplayer-');
    if (source === pokemonProvider.POKEMONTCGAPI) return row.id.startsWith('pokemontcgapi-');
    return !/^(tcgdex|tcgplayer|pokemontcgapi)-/.test(row.id);
  };
}

// English cards, then Japanese ones, then those of every other language alike.
const FIRST = ['English', 'Japanese'];
const byLanguage = (groups) => groups.flatMap(g => [
  ...FIRST.map(name => g.filter(r => r.lang === name)), g.filter(r => !FIRST.includes(r.lang)),
]).filter(g => g.length);

// Cards in the language asked for; in every language when there is none in it, or
// the line is written in another script. A number typed with its set's size,
// 059/193, is read off a card, whose language nobody said: the other cards that have it
// printed follow, but not the same card in translation.
function inLanguage(groups, f, language, line, asPrinted = false) {
  const only = (langs) => groups.map(g => g.filter(r => langs.includes(r.lang))).filter(g => g.length);
  if (f.languages.length) return only(f.languages);
  if (isForeignScript(line)) return groups;
  const own = only([language]);
  if (!own.length) return byLanguage(groups);
  if (!asPrinted) return own;
  const slot = (r) => `${r.set}|${r.key}`;
  const here = new Set(own.flat().map(slot));
  return [...own, ...byLanguage(groups.map(g => g.filter(r => r.lang !== language && !here.has(slot(r)))))];
}

// The ids that also pass what only the card's details tell, or null when nothing was
// asked about them. `more`: a typed filter was tried on the best few thousand only.
async function passing(game, groups, f, tests, money) {
  const sql = cardSql(game, f, money);
  let ids = null;
  let more = false;
  if (sql) {
    const few = countOf(groups) <= TESTED;
    const rows = await db.all(
      `SELECT cc.id FROM card_cache cc WHERE ${few ? 'cc.id IN (SELECT value FROM json_each(?))' : 'cc.game = ?'} AND ${sql.sql}`,
      [few ? JSON.stringify(groups.flat().map(r => r.id)) : game, ...sql.params]
    );
    ids = new Set(rows.map(r => r.id));
  }
  if (tests.card.length) {
    const left = ids ? groups.map(g => g.filter(r => ids.has(r.id))) : groups;
    const tried = slice(left, 0, TESTED).filter(r => !r.listed).map(r => r.id);
    more = countOf(left) > TESTED;
    const rows = await db.all('SELECT * FROM card_cache WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(tried)]);
    ids = new Set(rows.map(parseCardRow).filter(card => tests.card.every(test => test(card))).map(card => card.id));
  }
  return { ids, more };
}

// ---------------------------------------------------------------- the user's copies

async function findCopies(ask, names, groups, f, tests, money) {
  const { user, game } = ask;
  if (f.states.includes('missing')) return [];
  const narrowed = names || f.sets || f.years || f.numbers.length;
  const valuation = valuationOf(user);
  const rows = await mine.copies(user.id, game, {
    ids: narrowed ? groups.flat().map(r => r.id) : null,
    states: f.states, places: f.places, tags: f.tags, printing: f.printing, condition: f.condition,
    languages: f.languages, grade: f.grade,
    worth: f.prices.map(p => mine.worthClause(valuation, money.sql, p.cmp, p.amount)),
    card: cardSql(game, f, money, true), full: tests.copy.length > 0,
    value: ask.valued ? mine.worthSql(valuation, money.sql) : null,
  });
  let copies = rows;
  if (tests.copy.length) {
    copies = rows.map((r) => {
      const row = parseCardRow(r);
      return { ...row, card_id: r.id, id: r.entry_id, tag_names: JSON.parse(r.tag_names || '[]'), price_trend: copyValue(r, valuation) };
    }).filter(row => tests.copy.every(test => test(row)));
  }
  if (f.states.includes('dupes')) {
    const n = new Map();
    for (const c of copies) n.set(c.card_id, (n.get(c.card_id) || 0) + (c.quantity || 1));
    copies = copies.filter(c => n.get(c.card_id) > 1);
  }
  if (f.states.includes('want')) copies = copies.filter(c => ask.wanted.has(c.card_id));
  return copies;
}

// Copies that are the same thing in the hand, as one line with a count.
function stack(copies, lib, names) {
  const rank = names && new Map(names.map(n => [n.entry, n.rank]));
  const byKey = new Map();
  for (const c of copies) {
    const graded = c.grader && c.grader !== 'Raw';
    const key = [c.card_id, c.printing, c.condition, c.language, ...(graded ? [c.grader, c.grade, c.cert_number || c.id] : [])].join('|');
    const row = lib.byId.get(c.card_id);
    let one = byKey.get(key);
    if (!one) {
      byKey.set(key, one = {
        card_id: c.card_id, qty: 0, finish: c.printing || 'Normal', condition: c.condition || 'Near Mint', language: c.language || 'English',
        ...(graded ? { grader: c.grader, grade: c.grade } : {}), entries: [], trade: false, favorite: false, worth: c.worth || 0, row: row || { date: 0, set: '', no: '' },
        rank: rank ? rank.get(row && row.entry) ?? 9 : 0,
      });
    }
    one.qty += c.quantity || 1;
    one.entries.push(c.id);
    one.trade = one.trade || !!c.is_trade;
    one.favorite = one.favorite || !!c.favorite;
  }
  for (const one of byKey.values()) one.entries.sort((a, b) => b - a); // the newest first
  return [...byKey.values()].sort((a, b) => a.rank - b.rank || inOrder(a.row, b.row)
    || CONDITIONS.indexOf(a.condition) - CONDITIONS.indexOf(b.condition) || (a.finish < b.finish ? -1 : 1));
}

// ---------------------------------------------------------------- showing them

// Whole cards for a few ids, in that order: the row in card_cache, else what the
// source's list says (name, number, picture), marked as not known in full.
async function cardsOf(lib, ids) {
  if (!ids.length) return [];
  const rows = await db.all('SELECT * FROM card_cache WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(ids)]);
  const known = new Map(rows.map(r => [r.id, parseCardRow(r)]));
  const rest = ids.filter(id => !known.has(id) && lib.byId.has(id));
  if (rest.length) {
    const langs = [...new Set(rest.map(id => lib.byId.get(id).lang))];
    const slim = await db.all(
      `SELECT ref AS id, language, name, printed_name, set_id, number, image_url FROM card_name_list
        WHERE game = ? AND language IN (${marks(langs)}) AND ref IN (SELECT value FROM json_each(?))`,
      [lib.game, ...langs, JSON.stringify(rest)]
    );
    for (const r of slim) known.set(r.id, { ...r, game: lib.game, set_name: '', rarity: null, types: [], subtypes: [], price_trend: null });
  }
  return ids.map(id => known.get(id)).filter(Boolean).map((card) => {
    Object.assign(card, briefFields(card));
    if (!card.set_name) card.set_name = lib.setOf.get(library.bareSet(card.set_id))?.name || '';
    return card;
  });
}

// The user's copies as rows: the card, and where the newest of them is.
async function copyRows(lib, stacks) {
  const [cards, places] = await Promise.all([
    cardsOf(lib, [...new Set(stacks.map(s => s.card_id))]),
    mine.whereAre(stacks.flatMap(s => s.entries)),
  ]);
  const cardOf = new Map(cards.map(c => [c.id, c]));
  return stacks.filter(s => cardOf.has(s.card_id)).map(({ row, rank, card_id, ...s }) => {
    const at = s.entries.map(id => places.get(id)).filter(Boolean);
    return { card: cardOf.get(card_id), ...s, place: at[0] || null, places: new Set(at.map(p => p.id)).size, unplaced: s.entries.length - at.length };
  });
}

// Sets with how far the user is: of the numbers in the set, how many they have.
async function setRows(lib, user, sets) {
  if (!sets.length) return [];
  const ids = new Set(sets.map(s => s.id));
  const rows = lib.rows.filter(r => ids.has(r.set));
  const have = await mine.owned(user.id, rows.map(r => r.id));
  return sets.map((s) => {
    const own = rows.filter(r => r.set === s.id);
    const numbers = new Set(own.map(r => r.key));
    return {
      id: s.dbId, name: s.name, code: s.codes[0] || s.id, series: s.series, date: s.date, symbol: s.symbol,
      total: s.total || numbers.size, have: new Set(own.filter(r => have.has(r.id)).map(r => r.key)).size,
    };
  });
}

// The line with its card words replaced: "charzard 151" -> "charizard 151".
function reworded(reading, text) {
  const at = new Set(reading.wordAt);
  let put = false;
  return reading.src.map((piece, i) => {
    if (!at.has(i)) return piece;
    if (put) return null;
    put = true;
    return text;
  }).filter(p => p != null).join(' ');
}

// ---------------------------------------------------------------- one reading

async function run(ask, reading) {
  const { lib, game, money } = ask;
  const f = filtersOf(reading);
  const tests = compileTyped(ask, reading, f);
  if (!reading.words.length && !reading.chips.length) return { reading, f, names: null, all: [], groups: [], copies: [], list: null, more: false, found: 0 };
  const names = reading.words.length ? lib.index.match(reading.words, reading.exact) : null;
  const { all, shown, asPrinted } = names && !names.length ? { all: [], shown: [] } : gatherBest(lib, names, f, ask.inUse);

  let copies = names && !names.length ? [] : await findCopies(ask, names, all, f, tests, money);
  let groups = f.ownOnly ? [] : inLanguage(shown, f, ask.language, ask.q, asPrinted);
  let more = false;
  const source = tests.source.length ? lookup.fitting(reading, ask.lang, ask.usd) : null;
  if (source) {
    // What Scryfall says fits the line, all of it. Of a card it names one printing.
    const is = (row) => (f.ofPrinting ? row.id : row.entry);
    const fits = new Set(source.ids.map(id => lib.byId.get(id)).filter(Boolean).map(is));
    groups = groups.map(g => g.filter(r => fits.has(is(r)))).filter(g => g.length);
    copies = source.whole ? copies.filter(c => lib.byId.has(c.card_id) && fits.has(is(lib.byId.get(c.card_id)))) : [];
  } else if (groups.length && (f.ofCard || tests.card.length)) {
    const pass = await passing(game, groups, f, tests, money);
    more = pass.more;
    groups = groups.map(g => g.filter(r => pass.ids.has(r.id))).filter(g => g.length);
  }
  if (f.states.includes('want')) groups = groups.map(g => g.filter(r => ask.wanted.has(r.id))).filter(g => g.length);
  if (f.states.includes('missing') && groups.length) {
    const cards = [...new Set([...all, ...shown].flat())];
    const have = await mine.owned(ask.user.id, cards.map(r => r.id));
    const slots = new Set(cards.filter(r => have.has(r.id)).map(r => `${r.set}|${r.key}`));
    groups = groups.map(g => g.filter(r => !have.has(r.id) && !slots.has(`${r.set}|${r.key}`))).filter(g => g.length);
  }
  // `partly`: which of their own cards fit is not known, only some of them.
  const hit = { reading, f, names, all, groups, copies, more, partly: !!source && !source.whole };
  hit.list = ask.apart && !f.ownOnly && (names || (!f.ofPrinting && (f.ofCard || f.typed.length))) ? nameList(hit) : null;
  if (f.ordered) inOrderOf(source.ids, hit, lib);
  hit.found = copies.length + (hit.list ? hit.list.length : countOf(groups)) || (source && !source.asked ? 1 : 0);
  return hit;
}

// What was found in the order Scryfall sent it, whatever the names.
function inOrderOf(ids, hit, lib) {
  const place = new Map();
  ids.forEach((id, i) => {
    const row = lib.byId.get(id);
    for (const what of row ? [row, row.entry] : []) if (!place.has(what)) place.set(what, i);
  });
  const by = (a, b) => (place.get(a) ?? ids.length) - (place.get(b) ?? ids.length);
  if (hit.list) hit.list.sort((a, b) => by(a.entry, b.entry));
  if (hit.groups.length) hit.groups = [Object.assign(hit.groups.flat().sort(by), { sorted: true })];
}

// A game whose cards have dozens of printings each (Magic) lists names first and the
// printings of one beside them. The name itself comes first, then the well-known ones
// that have the words, then those whose words were typed whole before one still being
// typed; and among those the most played (library.js). Not the ones with most cards
// here: a name would move as soon as its printings are looked up.
const KNOWN = 20;
const CLASS = [0, 2, 3, 2, 3, 4, 5];
const weightOf = ({ entry }) => entry.weight || 0;
const nameClass = (n) => (n.rank > 0 && n.rank < 5 && weightOf(n) >= KNOWN ? 1 : CLASS[n.rank]);
const byName = (a, b) => (a.entry.name < b.entry.name ? -1 : a.entry.name > b.entry.name ? 1 : 0);
function nameList({ f, groups, names }) {
  const rows = new Map();
  for (const g of groups) for (const r of g) { const list = rows.get(r.entry); if (list) list.push(r); else rows.set(r.entry, [r]); }
  // Only filters ("t:goblin c:r"): the names that have a card they fit.
  if (!names) return [...rows].map(([entry, own]) => ({ entry, rank: 0, rows: own })).sort((a, b) => weightOf(b) - weightOf(a) || byName(a, b));
  // A name nobody has looked up yet may well have a printing in the set asked for;
  // only a line with nothing but words can list it before that is known.
  const open = !f.ofCard && !f.typed.length && !f.sets && !f.years && !f.numbers.length && !f.states.length && !f.languages.length;
  return names.filter(n => rows.has(n.entry) || (open && n.entry.listed)).map(n => ({ ...n, rows: rows.get(n.entry) || [] }))
    .sort((a, b) => nameClass(a) - nameClass(b) || weightOf(b) - weightOf(a) || a.rank - b.rank || byName(a, b));
}

module.exports = { run, named, byName, moneyOf, fromSourceInUse, inLanguage, stack, slice, countOf, copyRows, cardsOf, setRows, reworded, inOrder, priceSql, RARITY };
