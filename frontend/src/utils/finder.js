// The search box, apart from asking and drawing: what an answer (backend/src/finder)
// becomes on screen, the edits a press makes to the typed line, what + adds, and the
// searches this browser remembers. components/finder/ does the rest.
import { splitLine, without } from '../../../shared/cardFind.mjs';
import { conditionLabel, isBinderType, printingShort } from './cardOptions.js';
import { finishesOf, usualFinish } from './addFlow.js';
import { langLabel } from './languages.js';

// ---------------------------------------------------------------- the questions

const address = (path, params) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '' && v !== false) p.set(k, v === true ? '1' : v);
  return `${path}?${p}`;
};
export const findUrl = ({ recent, ...ask }) => address('/api/find', { ...ask, recent: (recent || []).join(',') });
export const printingsUrl = (ask) => address('/api/find/printings', ask);
export const resultsUrl = (ask) => address('/api/find/all', ask);
export const elsewhereUrl = (q, games) => address('/api/find/elsewhere', { q, games: games.join(',') });
export const everyUrl = ({ games, ...ask }) => address('/api/find/every', { ...ask, games: games.join(',') });

// When to put the same question again: once the line has rested, to have what an
// answer lacks looked up (`deep`); while that runs, for what it found; and while the
// game's card list is still coming in. `rested` is how long ago the question was first
// put, and `asked` counts the times, so that one that never ends is given up.
const RESTED_MS = 350;
export function askAgain(answer, rested, asked) {
  const again = (kind, most, wait, deep) => ((asked[kind] = (asked[kind] || 0) + 1) > most ? null : { wait, deep });
  if (answer.asking === 'open') return again('open', 6, Math.max(0, RESTED_MS - rested), true);
  if (answer.asking === 'running') return again('running', 25, 700, false);
  if (answer.list?.state === 'loading') return again('loading', 120, 1500, false);
  return null;
}

// Nothing came of the line, and nothing is still being looked up.
export const foundNothing = (a) => !!a.q.trim() && !a.asking && a.list?.state !== 'loading'
  && !a.have.copies && !(a.cards?.total || a.names?.total) && !a.sets.length && !a.places.length && !a.decks.length;

// ---------------------------------------------------------------- several games at once

const totalIn = (a) => a.names?.total ?? a.cards?.total ?? 0;
export const countsOf = (answers) => Object.fromEntries(answers.filter(a => !a.fix).map(a => [a.game, totalIn(a)]));

// What each game has for one line (GET /api/find/every), as one answer: `answers` are
// those of the games that have something, the ones that have the words only inside
// others last. A game that has just what was typed leaves out those that only have
// something like it.
export function across(q, answers) {
  const found = answers.filter(a => a.have.copies || totalIn(a) || a.sets.length || a.decks.length);
  const kept = (a) => (a.fix ? a.fix.to.split(' ').length : Infinity);
  const most = Math.max(...found.map(kept));
  const games = found.filter(a => kept(a) === most).sort((a, b) => !!a.inside - !!b.inside);
  const sum = (of) => games.reduce((n, a) => n + of(a), 0);
  const first = (test) => answers.find(test);
  const list = first(a => a.list.state === 'loading') || first(a => a.list.state === 'failed');
  return {
    q, answers: games, words: [], chips: [], bad: answers[0]?.bad || [], also: [], hints: [], fix: null,
    list: list ? { state: list.list.state, game: list.game } : { state: 'ready' },
    asking: (first(a => a.asking === 'running') || first(a => a.asking))?.asking || null,
    error: first(a => a.error)?.error || null,
    have: { copies: sum(a => a.have.copies), rows: [] }, cards: { total: sum(totalIn), rows: [] },
    sets: games.flatMap(a => a.sets), decks: games.flatMap(a => a.decks), places: answers[0]?.places || [],
  };
}

// ---------------------------------------------------------------- an answer as rows

// Every line the arrow keys stop at is a row: an id that stays the same from one
// answer to the next, a kind, and what it shows.
//   own     a stack of the user's copies     { card, stack }
//   card    a card                           { card, have, entries, want }
//   name    a card name (Magic)              { name, printings, have, picture }
//   printing  one of that name's cards       as card
//   set, place, deck                         { set } { place } { deck }
//   line    a search made before             { q, have, all }
//   game    the same words in another game   { game, cards }
// With several games on screen a row says what it is `of`: { game, words, chips }, its
// game and how the line was read there.
export const ownRow = (stack) => ({
  id: ['own', stack.card.id, stack.finish, stack.condition, stack.language,
    // Two slabs of one card are two things, told apart by the oldest copy's id.
    ...(stack.grader ? [stack.grader, stack.grade, stack.entries[stack.entries.length - 1]] : [])].join('|'),
  kind: 'own', card: stack.card, stack,
});
export const cardRow = ({ card, have = 0, entries = [], want = null }) => ({ id: `card|${card.id}`, kind: 'card', card, have, entries, want });
export const printingRow = (row) => ({ ...cardRow(row), id: `printing|${row.card.id}`, kind: 'printing' });
export const nameRow = (row) => ({ id: `name|${row.name}`, kind: 'name', ...row });

// The line is nothing but a number: "151", "006".
const loneNumber = ({ words, chips, bad }) => (!words.length && !bad.length && chips.length === 1 && chips[0].k === 'no' ? chips[0] : null);

const FROM_EACH = 5; // rows of one game among several

// The panel's sections, top to bottom: { key, rows, count, all, value }. `count` goes
// beside the heading and `all` says which results page "See all" opens, when there is
// more than is shown. `remembered` is recentShown()'s, for the empty line. An answer of
// several games has a section for each, with its `game`, and the `fix` it was found by.
export function sectionsOf(answer, remembered = []) {
  const out = [];
  const add = (key, rows, more) => { if (rows.length) out.push({ key, rows, ...more }); };
  if (!answer) return out;
  const storage = () => add('storage', [
    ...(answer.decks || []).map(deck => ({ id: `deck|${deck.id}`, kind: 'deck', deck })),
    ...(answer.places || []).map(place => ({ id: `place|${place.id}`, kind: 'place', place })),
  ]);

  if (answer.answers && answer.q.trim()) {
    for (const a of answer.answers) {
      const of = { game: a.game, words: a.words, chips: a.chips };
      const rows = sectionsOf({ ...a, decks: [], places: [] }).flatMap(s => s.rows).slice(0, FROM_EACH).map(r => ({ ...r, of }));
      const total = totalIn(a);
      const cards = new Set(rows.map(r => r.card?.id || r.name).filter(Boolean)).size;
      add(`game|${a.game}`, rows, { game: a.game, count: total || null, all: total > cards || a.cards?.more ? 'all' : null, fix: a.fix });
    }
    storage();
    return out;
  }
  const sets = (answer.sets || []).map(set => ({ id: `set|${set.id}`, kind: 'set', set }));

  if (!answer.q.trim()) {
    const cards = new Map((answer.recent || []).map(r => [r.card.id, r.copy ? ownRow(r.copy) : cardRow(r)]));
    add('recent', remembered.map(x => (x.q ? { id: `line|${x.q}`, kind: 'line', ...x } : cards.get(x.id))).filter(Boolean));
    add('newest', sets);
    return out;
  }

  const own = answer.have.rows.map(ownRow);
  const cards = (answer.cards ? answer.cards.rows : []).map(cardRow);
  const shown = new Set([...own, ...cards].map(r => r.card.id)).size;
  const total = answer.cards ? answer.cards.total : 0;
  const all = total > shown || answer.cards?.more ? 'all' : null;
  // A line that is a set, or a number a set is also called, starts with the set.
  const setFirst = !answer.words.length && sets.length > 0;
  if (setFirst) add('set', sets);
  const number = loneNumber(answer);
  if (number) {
    add('numbered', [...own, ...cards], { value: number.val, count: total, all });
  } else {
    const copies = own.reduce((n, r) => n + r.stack.qty, 0);
    add('have', own, { count: answer.have.copies, all: answer.have.copies > copies ? 'mine' : null });
    if (answer.names) add('names', answer.names.rows.map(nameRow), { count: answer.names.total, all: answer.names.total > answer.names.rows.length ? 'all' : null });
    else add('cards', cards, { count: all ? total : cards.length, all });
  }
  if (!setFirst) add('sets', sets);
  storage();
  return out;
}

export const rowsOf = (sections) => sections.flatMap(s => s.rows);

// The row an arrow key moves to, from the selected one. Nothing selected is above the
// first; the list does not wrap round.
export function nextRow(rows, id, step) {
  if (!rows.length) return null;
  const at = rows.findIndex(r => r.id === id);
  return rows[Math.max(0, Math.min(rows.length - 1, at + step))].id;
}

// ---------------------------------------------------------------- in words

// What a game calls a card's kind, where that is not its type.
const KIND = { mtg: 'color', lorcana: 'ink', onepiece: 'color', digimon: 'color', gundam: 'color', cyberpunk: 'color', champions: 'aspect' };

// A chip as { name, value }: "set 151", "over $20". `symbol` is the currency's.
export function chipText(t, chip, game, symbol = '$') {
  const { k, val } = chip;
  const said = (name, value) => ({ name: t(`finder.chip.${name}`), value });
  switch (k) {
    case 'set': return said('set', chip.many ? t('finder.chip.sets', { name: val, count: chip.many }) : val);
    case 'no': return said('number', val);
    case 'year': return said('year', val);
    case 'fin': return said('finish', printingShort(t, val, game));
    case 'cond': return said('condition', conditionLabel(t, val));
    case 'lang': return said('language', langLabel(val));
    case 'kind': return said(KIND[game] || 'type', val);
    case 'rar': return said('rarity', val);
    case 'over': case 'under': return said(k, `${symbol}${val}`);
    case 'loc': return said('in', val);
    case 'tag': return said('tag', val);
    case 'grade': return chip.grader ? said('grade', chip.grade == null ? chip.grader : `${chip.grader} ${chip.grade}`) : { name: '', value: t('finder.chip.graded') };
    case 'st': return { name: '', value: t(`finder.chip.is.${val}`) };
    default: return said('filter', val);
  }
}

// Which one on a binder's page or in a box's row: "pocket 6", "spot 6".
export const slotText = (t, binder, n) => t(binder ? 'finder.place.slot' : 'finder.place.card', { n });

// Where a copy is: "Kanto binder, page 1, pocket 6"; a page with a name of its own by
// that name. `place` null is a copy in no box.
export function placeText(t, place) {
  if (!place) return t('cards.unsorted');
  const { name, page, slot, binder } = place;
  const parts = [name];
  if (page) {
    parts.push(page.label || t(binder ? 'finder.place.page' : 'finder.place.row', { n: page.idx }));
    if (slot) parts.push(slotText(t, binder, slot));
  }
  return parts.join(', ');
}

// Where a copy is, from its row (POST /collection/lookup).
export const placeOfCopy = (row) => (row.location_id == null ? null : {
  id: row.location_id, name: row.location_name, type: row.location_type, binder: isBinderType(row.location_type),
  page: row.compartment_idx == null ? null : { idx: row.compartment_idx, label: row.compartment_label || '' },
  slot: row.compartment_idx != null && row.position >= 1000 ? Math.floor(row.position / 1000) : null,
});

// The same for a stack, which can be in more than one place.
export function stackPlaceNote(t, text, places, unplaced) {
  const said = places > 1 ? t('finder.place.andMore', { place: text, count: places - 1 }) : text;
  return unplaced > 0 ? `${said} · ${t('finder.place.loose', { count: unplaced })}` : said;
}
export function stackPlaceText(t, stack, justAdded = false) {
  const { place, places, unplaced } = stack;
  const text = stackPlaceNote(t, placeText(t, place), places, place && unplaced);
  return justAdded ? t('finder.place.justAdded', { place: text }) : text;
}

// What a page of results is called: the card's name, the words looked for, or what the
// line's first filter says.
export function lineTitle(t, { name, words, chips }, game, symbol) {
  const said = name || words.join(' ');
  if (said) return said.charAt(0).toLocaleUpperCase() + said.slice(1);
  return chips.map(c => chipText(t, c, game, symbol).value).join(chips.every(c => c.k === 'syntax') ? ' ' : ', ');
}

// ---------------------------------------------------------------- edits to the line

export const withoutChip = without;

// The line without the words looked for in names: only its filters.
export function withoutName(line, { chips, bad }) {
  const used = new Set([...chips, ...bad].flatMap(c => c.at));
  return splitLine(line).filter((_, i) => used.has(i)).join(' ');
}

// The line for one of the names it finds: that name, and its filters as they are.
export const lineOfName = (name, answer) => [`"${name}"`, withoutName(answer.q, answer)].filter(Boolean).join(' ');

// Filters to show that there are such things. Magic's are Scryfall's.
export const examplesFor = (game) => (game === 'mtg'
  ? ['t:creature', 'c:red', 'mv<=2', 'r:rare', 'f:modern', 'is:trade', 'added<30d', 'qty>=4']
  : ['is:trade', 'is:fav', 'is:dupes', 'added<30d', 'qty>=4', 'paid>5']);

const quoted = (value) => { const v = String(value).replace(/"/g, ''); return /[\s:=<>()]/.test(v) ? `"${v}"` : v; };
const TERMS = {
  set: v => [`set:${quoted(v)}`],
  rarity: v => [`rarity:${quoted(v)}`],
  is: v => [`is:${v}`],
  price: ({ from, to }) => [from ? `price>=${from}` : '', to ? `price<${to}` : ''].filter(Boolean),
};
const CHIPS = { set: ['set'], rarity: ['rar'], is: ['st'], price: ['over', 'under'] };
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// What a second choice of its kind takes the place of: having and missing exclude each
// other, and so do prices. A second set or rarity is one more.
const INSTEAD = { is: /^is:(mine|missing)$/, price: /^price(>=|<)[\d.]+$/ };

// The line with one of the choices beside the results put in or taken out. `on` is
// whether it is in now. `chips` are of `read`, the line last answered: another choice
// may have been made since.
export function toggleFilter(line, chips, what, value, on, read = line) {
  const words = splitLine(line);
  const before = splitLine(read);
  const drop = (test) => words.forEach((word, i) => { if (word && test(word)) words[i] = ''; });
  const terms = TERMS[what](value);
  if (on && terms.some(x => words.includes(x))) {
    drop(word => terms.includes(word));
  } else {
    const kind = chips.filter(c => CHIPS[what].includes(c.k) && (what !== 'is' || c.val === 'mine' || c.val === 'missing'));
    const exact = kind.filter(c => same(c.val, value));
    const gone = on ? (exact.length ? exact : kind) : INSTEAD[what] ? kind : [];
    for (const i of gone.flatMap(c => c.at)) {
      const at = words[i] === before[i] ? i : words.indexOf(before[i]);
      if (at >= 0) words[at] = '';
    }
    if (!on && INSTEAD[what]) drop(word => INSTEAD[what].test(word));
  }
  return [...words.filter(Boolean), ...(on ? [] : terms)].join(' ');
}

// Whether the line asks for this price range (toggleFilter's price).
export function isPriceOn(chips, { from, to }) {
  const over = chips.filter(c => c.k === 'over').map(c => Number(c.val));
  const under = chips.filter(c => c.k === 'under').map(c => Number(c.val));
  return (over[0] ?? 0) === (from || 0) && (under[0] ?? null) === (to ?? null) && over.length + under.length > 0;
}

// ---------------------------------------------------------------- adding

// The copy + adds of a card: in the condition and finish typed, if they were ("char
// lp reverse"); else Near Mint, in its usual finish.
export function copyToAdd(card, chips = [], game = card.game) {
  const typed = (k) => chips.find(c => c.k === k)?.val;
  const finishes = finishesOf(game);
  return {
    condition: typed('cond') || 'Near Mint',
    printing: finishes.includes(typed('fin')) ? typed('fin') : usualFinish(card, game),
    language: card.language || 'English',
  };
}

// ---------------------------------------------------------------- what was searched

// The last searches and cards of this browser, newest first, per game, and under 'all'
// the lines looked for in all of them. They belong to one account on one server: another
// one's are not shown, and signing out drops them.
const RECENT_KEY = 'bindarr_recent_searches';
const KEEP = 8;

function readAll(owner, storage) {
  try {
    const all = JSON.parse(storage.getItem(RECENT_KEY));
    if (all && all.owner === owner && all.games) return all;
  } catch { /* nothing yet, or not readable */ }
  return { owner, games: {} };
}

export function recentOf(owner, game, storage = globalThis.localStorage) {
  const list = readAll(owner, storage).games[game];
  return Array.isArray(list) ? list.filter(x => x && (typeof x.q === 'string' || typeof x.id === 'string')) : [];
}

// Put a search ({ q, have, all }) or a card ({ id }) first in the list.
export function remember(owner, game, entry, storage = globalThis.localStorage) {
  const q = entry.q == null ? null : String(entry.q).trim();
  if (entry.id == null && !q) return;
  const one = q ? { q, have: entry.have || 0, all: entry.all || 0 } : { id: entry.id };
  const all = readAll(owner, storage);
  all.games[game] = [one, ...recentOf(owner, game, storage).filter(x => (q ? x.q == null || !same(x.q, q) : x.id !== one.id))].slice(0, KEEP);
  try { storage.setItem(RECENT_KEY, JSON.stringify(all)); } catch { /* storage full or blocked */ }
}

export function forgetRecent(storage = globalThis.localStorage) {
  try { storage.removeItem(RECENT_KEY); } catch { /* storage blocked */ }
}

// The ones the empty box shows: four, at most three of them cards.
export function recentShown(list) {
  let cards = 0;
  return list.filter(x => x.q != null || ++cards <= 3).slice(0, 4);
}
