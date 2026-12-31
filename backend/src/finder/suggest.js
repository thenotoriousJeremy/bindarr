// What the lines of an imported list could be that named no card for certain: what is off
// about each, and the cards to ask about, the likeliest first.
//
// The search box's library knows every name of a game, so a name spelled differently, a
// number that is not that card's or a set that is none still lead to the card that was
// meant. Of Magic it has the names only: Scryfall is asked for their printings, all the
// lines in a request or two.
//
// A suggestion is never taken for an answer: the person says yes to it, or picks another.
'use strict';
const games = require('../utils/games');
const languages = require('../utils/languages');
const { matcher } = require('../utils/setCatalogueMatch');
const library = require('./library');
const lists = require('./lists');
const match = require('./match');
const { compareNumbers, fold, numberKey, parseLine } = require('../../../shared/cardFind.mjs');

const LINES = 300;      // looked at for one list; past that a line only says what is off
const CARDS = 12;       // offered for one
const NAMES = 4;        // tried for a misspelled one
const GUESS_MS = 4000;  // spent on what misspelled names could be: past that it is no list of this game's cards
const BREATH_MS = 25;   // of work before other requests get their turn

// Why the import did not find a line's card (importPipeline resolveOne) -> what is off.
const OFF = {
  ambiguous: 'several', other_name: 'name', not_found: 'not_found', set_not_found: 'set',
  missing_identity: 'no_name', unknown_game: 'game', lookup_failed: 'failed', no_count: 'no_count',
};

// ---------------------------------------------------------------- reading a line

// The sets a line names, by their code or their name: null where it names none, empty
// where there is none such.
function setFinder(lib) {
  const listed = matcher(lib.sets.map(({ id, name }) => ({ id, name })));
  return ({ set_code, set_id, set_name }) => {
    const said = [set_code || set_id, set_name].map(s => String(s || '').trim()).filter(Boolean);
    if (!said.length) return null;
    for (const s of said) {
      const hits = lib.sets.filter(set => set.codes.includes(s.toLowerCase()) || set.key === fold(s));
      if (hits.length) return new Set(hits.flatMap(set => set.ids));
    }
    const row = listed(said[0], said[said.length - 1]);
    return new Set(row ? [row.id] : []);
  };
}

// A name as the file has it, then without what apps add to one: "(Magic 2010)", "[Holo]",
// " - 063/198", the other face.
const spellings = (name) => [...new Set([
  name, name.replace(/\s*[([][^()[\]]*[)\]]\s*$/, ''), name.replace(/\s+-\s+\S*\d\S*$/, ''), name.split(' // ')[0],
].map(n => fold(n)).filter(Boolean))].map(n => n.split(' '));

// A name without words before or after it that no card has ("Charizard ex Full Art"), as
// long as most of it is left.
const parts = (words) => {
  const enough = Math.max(4, words.join('').length * 0.4);
  const cut = words.slice(1).flatMap((_, i) => [words.slice(0, words.length - 1 - i), words.slice(i + 1)]);
  return cut.filter(kept => kept.join('').length >= enough);
};

// The names of the library a line means, and whether one of them is just what it says.
// `exact`: only such a one. A list has whole names in it, so this is stricter than the
// search box, where a word can be the beginning of one: no guess is better than a wild
// one, and another game's list should find next to nothing.
function namesOf({ index }, name, { exact = false } = {}) {
  const said = spellings(String(name || ''));
  const called = (list) => list.map(words => index.match(words, true)).find(hits => hits.length) || [];
  const all = called(said).map(hit => hit.entry);
  if (all.length || exact) return { entries: all, sure: true };
  const guesses = [
    () => said.map(words => index.match(words, false, false)).find(hits => hits.length)?.map(hit => hit.entry),
    () => said.map(words => index.alike(words.join(' '))).find(near => near.length),
    () => called(said.flatMap(parts)).map(hit => hit.entry),
  ];
  for (const guess of guesses) {
    const entries = guess() || [];
    if (entries.length) return { entries: entries.slice(0, NAMES), sure: false };
  }
  return { entries: [], sure: false };
}

// "Monkey.D.Luffy OP01-003" in a name's place: read as the search box would.
function readWhole(lib, { name, set_code, set_name, number }) {
  const { index } = lib;
  const reading = parseLine([name, set_code || set_name, number].filter(Boolean).join(' '), {
    isWord: index.isWord, isWholeWord: index.isWholeWord, isPhrase: index.isPhrase, isName: index.isName,
    sets: lib.sets, places: [], tags: [], kinds: new Map(), rarities: new Map(), finishes: [], years: () => [],
  });
  return reading.chips.some(chip => chip.k === 'no') ? match.named(lib, reading) : [];
}

// ---------------------------------------------------------------- the cards

// How far a printing is from what the line says: 0 its set and number, 1 its set, 2 its
// number, 3 neither.
function farFrom(line) {
  const key = numberKey(line.number);
  const sets = line.sets || line.hint;
  return (row) => (sets && sets.has(row.set) ? 0 : 2) + (key && (row.key === key || row.tail === key) ? 0 : 1);
}
const asRow = (card) => ({ set: String(card.set_id || '').replace(/^mtg-/, '').toLowerCase(), key: numberKey(card.number), no: card.number });

// The printings of a line's names, nearest first, then in the order of the names and then
// the newest, in its language where there are any.
function printings(line, entries, inUse = () => true) {
  const far = farFrom(line);
  const rows = entries.flatMap(entry => entry.rows || []).filter(inUse);
  const own = rows.filter(row => row.lang === line.language);
  const nth = new Map(entries.map((entry, i) => [entry, i]));
  return (own.length ? own : rows)
    .sort((a, b) => far(a) - far(b) || nth.get(a.entry) - nth.get(b.entry) || match.inOrder(a, b));
}

async function fromLibrary(lib, lines) {
  const inUse = await match.fromSourceInUse(lib.game);
  for (const line of lines) {
    let rows = printings(line, line.entries, inUse);
    if (!rows.length && !line.exact) {
      rows = readWhole(lib, line).filter(inUse);
      const own = rows.filter(row => row.lang === line.language);
      if (own.length) rows = own;
      line.sure = rows.length > 1;
    }
    if (rows.length) line.far = farFrom(line)(rows[0]);
    line.ids = rows.slice(0, CARDS).map(row => row.id);
  }
  const cards = new Map((await match.cardsOf(lib, [...new Set(lines.flatMap(line => line.ids))])).map(card => [card.id, card]));
  for (const line of lines) line.cards = line.ids.map(id => cards.get(id)).filter(Boolean);
}

// Magic: one printing of each name, in the set the line names where it is in that, and
// those of the likeliest name that are here already.
async function fromScryfall(lib, lines) {
  const scryfallApi = require('../scryfallApi');
  const asks = lines.flatMap(line => line.entries.map(entry => ({
    line, name: entry.ref || entry.name, set_id: [...(line.sets || line.hint || [])][0] || String(line.set_code || '').toLowerCase() || undefined,
  })));
  const fetch = async (rows) => {
    if (!rows.length) return;
    const { cards, pairs } = await scryfallApi.bulkFetchByIdentifier(rows);
    await scryfallApi.cacheCards(cards);
    for (const { row, card } of pairs) row.card = card;
  };
  try {
    await fetch(asks);
    for (const ask of asks) ask.inSet = !!(ask.card && ask.set_id);
    const again = asks.filter(ask => !ask.card && ask.set_id);
    for (const ask of again) ask.set_id = undefined;
    await fetch(again);
  } catch (error) {
    console.warn(`Import: Scryfall could not be asked for suggestions: ${error.message}`);
  }
  const here = new Map(lines.map(line => [line, printings(line, line.entries.slice(0, 1)).slice(0, CARDS).map(row => row.id)]));
  const known = new Map((await match.cardsOf(lib, [...new Set([...here.values()].flat())])).map(card => [card.id, card]));
  for (const line of lines) {
    const found = asks.filter(ask => ask.line === line && ask.card);
    // A set nobody here has heard of is one after all where Scryfall has the card in it.
    const inSet = found.find(ask => ask.inSet);
    if (inSet && line.sets && !line.sets.size) line.sets.add(inSet.set_id);
    const far = farFrom(line);
    const all = [...found.map(ask => ask.card), ...here.get(line).map(id => known.get(id)).filter(Boolean)];
    // The plain card of a set has the lowest number; elsewhere Scryfall's choice leads.
    line.cards = [...new Map(all.map(card => [card.id, card])).values()].map(card => ({ card, row: asRow(card) }))
      .sort((a, b) => far(a.row) - far(b.row) || (far(a.row) < 2 ? compareNumbers(a.row.no, b.row.no) : 0)).map(x => x.card).slice(0, CARDS);
    line.far = line.cards.length ? far(asRow(line.cards[0])) : 3;
  }
}

// ---------------------------------------------------------------- what is off

function offOf(line) {
  const said = OFF[line.reason] || 'not_found';
  if (['name', 'failed', 'no_count'].includes(said) || !line.cards.length) return said;
  if (!line.sure) return 'spelling';
  const sets = line.sets || (line.hint?.size ? line.hint : null);
  if (!sets) return 'no_set';
  if (!sets.size) return 'set';
  if (line.far > 1) return 'not_in_set';
  if (!line.number) return 'no_number';
  return line.far === 1 ? 'number' : 'several';
}

// The ones without a word in brackets first: "Roronoa Zoro (025)", then its "(Parallel)".
const plainest = (cards) => [...cards].sort((a, b) => a.name.length - b.name.length);
// Whether the first of them is the plain card and the others are only its special
// printings: a list that says nothing of one means the plain card.
const isPlain = ([first, ...others]) => !!first && others.length > 0 && others.every(c => c.name.startsWith(`${first.name} (`));

async function forGame(game, lines) {
  for (const code of new Set(lines.map(line => languages.toCode(line.language)))) await lists.wait(game, code);
  const lib = await library.open(game);
  const setsOf = setFinder(lib);
  const enough = Date.now() + GUESS_MS;
  let since = Date.now();
  for (const line of lines) {
    line.sets = setsOf(line);
    // Cardmarket writes the set after the name, "Lightning Bolt (Magic 2010)".
    line.hint = setsOf({ set_name: (/[([]([^()[\]]+)[)\]]\s*$/.exec(line.name || '') || [])[1] });
    Object.assign(line, namesOf(lib, line.name, { exact: line.exact || Date.now() > enough }));
    if (Date.now() - since < BREATH_MS) continue;
    await new Promise((done) => { setTimeout(done); });
    since = Date.now();
  }
  await (games.get(game).finder === 'names' ? fromScryfall(lib, lines) : fromLibrary(lib, lines));
}

// suggest(asks): asks are { item, reason, candidates } (importPipeline planImport), an
// item as the import reads it and the cards its own look-up left to choose from. Returns
// { off, candidates, sure } for each, in the same order; `sure` where the first candidate
// needs no asking.
async function suggest(asks) {
  const lines = asks.slice(0, LINES).map(({ item, reason, candidates }) => ({
    name: item.name, set_code: item.set_code || item.set_id, set_name: item.set_name, number: item.collector_number || item.number,
    language: languages.toName(item.language), game: item.game, reason, candidates,
    exact: reason === 'no_count', entries: [], sure: false, sets: null, hint: null, cards: [], far: 3,
  }));
  // Several cards with the set and number it names: it is one of those, unless its name
  // is another card's.
  const isCalled = (line) => (c) => line.language !== 'English' || fold(c.name).startsWith(fold(line.name));
  for (const line of lines) if (line.reason === 'ambiguous' && line.number && !line.candidates.some(isCalled(line))) line.reason = 'other_name';
  const settled = (line) => line.reason === 'ambiguous' && !!line.number;
  for (const game of new Set(lines.map(line => line.game).filter(games.isGame))) {
    const open = lines.filter(line => line.game === game && !settled(line));
    if (!open.length) continue;
    await forGame(game, open).catch(error => console.warn(`Import: no suggestions for ${game}: ${error.message}`));
  }
  return asks.map((ask, i) => {
    const line = lines[i];
    if (!line) return { off: OFF[ask.reason] || 'not_found', candidates: ask.candidates };
    if (settled(line)) {
      const candidates = plainest(line.candidates);
      return { off: 'several', candidates, sure: isPlain(candidates) };
    }
    const own = new Set(line.cards.map(card => card.id));
    const others = line.candidates.filter(c => !own.has(c.card_id));
    const off = offOf(line);
    // The card that has the number comes second: the name is likelier to be right.
    const [first, ...rest] = line.cards;
    const candidates = (off === 'name' && first ? [first, ...others, ...rest] : [...line.cards, ...others]).slice(0, CARDS);
    // A Magic card named without its number, or its set too, a comma aside: its usual
    // printing, which the import takes for one that is spelled to the letter.
    return { off, candidates, sure: ['no_set', 'no_number'].includes(off) && games.get(line.game).finder === 'names' && line.entries.length === 1 };
  });
}

module.exports = { suggest };
