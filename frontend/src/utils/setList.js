// Picking a set by its name or code (components/SetPicker.jsx): which of a game's sets a
// typed line means. Pure; utils/useSetList.js asks the server for them.
import { fold } from '../../../shared/cardFind.mjs';
import { setCode } from './languages.js';
import { artUrl } from './cardArt.js';

const OWN_SHOWN = 12;
const SHOWN = 60;

// A set's code as people write it: without the game in front, in capitals.
export const codeOf = (id) => (setCode({ set_id: id }) || '').toUpperCase();

// `mine` are the sets someone has cards of, most first (GET /api/set-completion/sets),
// `sets` all of the game's, oldest first (GET /api/sets). Answers { own, rest }, the newest
// first in `rest`; a set whose name or code is exactly what was typed comes before others.
export function matchSets(typed, { mine = [], sets = [] } = {}) {
  const line = fold(typed);
  const names = (s) => [s.code, s.name, s.other].map(fold);
  const pick = (list, most) => {
    const hits = line ? list.filter(s => names(s).some(n => n.includes(line))) : list;
    const same = (s) => names(s).includes(line);
    return line ? [...hits.filter(same), ...hits.filter(s => !same(s))].slice(0, most) : hits.slice(0, most);
  };
  const own = pick(mine.map(s => ({ id: s.set_id, code: codeOf(s.set_id), name: s.set_name || codeOf(s.set_id), lang: s.lang, owned: s.owned })), OWN_SHOWN);
  const shown = new Set(own.map(s => s.code));
  const rest = pick(sets.map(s => ({ id: s.id, code: codeOf(s.id), name: s.name, other: s.ptcgo_code, year: String(s.release_date || '').slice(0, 4) })).reverse(), SHOWN + OWN_SHOWN);
  return { own, rest: rest.filter(s => !shown.has(s.code)).slice(0, SHOWN) };
}

// ------------------------------------------------ the Sets page (components/sets/)

// `mine` below is GET /api/set-completion/started's: { setId, setName, lang, ownedUnique,
// totalCards, percent, pictures }, the furthest along first.
const year = (s) => String(s?.release_date || '').slice(0, 4);
// What a set can be shown by, best first: its symbol, its logo, one of its cards, that card's
// picture at TCGplayer. More than one, as sources name pictures that are not there. TCGdex
// names its own without a file type and leaves the choice to the asker.
const cardsOf = (s) => [s?.card_url, s?.card_spare_url].filter(Boolean);
const symbolsOf = (s) => [s?.symbol_url, s?.logo_url, ...cardsOf(s)].filter(Boolean)
  .map(url => (/^https:\/\/assets\.tcgdex\.net\/.*\/(symbol|logo)$/.test(url) ? `${url}.webp` : url));
// "Scarlet & Violet". Magic's sets come with a kind ("from_the_vault") where the others
// have a series.
export const seriesOf = (s) => (s && s.game !== 'mtg' && s.series !== s.name && s.series) || '';
const byCode = (sets) => new Map(sets.map(s => [codeOf(s.id), s]));
const asOwn = (m, s) => ({
  id: m.setId, name: m.setName, lang: m.lang, owned: m.ownedUnique, total: m.totalCards, percent: m.percent, pictures: m.pictures || [], artless: m.artless || [],
  missing_value: m.missing_value, unpriced_missing: m.unpriced_missing,
  series: seriesOf(s), year: year(s), date: String(s?.release_date || ''), code: codeOf(m.setId), other: s?.ptcgo_code, symbols: symbolsOf(s), cards: cardsOf(s),
});

// Up to three pictures of a set's owned cards: their images, then art added on this
// install for cards that have none (`art` is the art index, utils/cardArt.js), which
// is the only picture a custom card usually has.
export const picturesOf = (set, art) => [
  ...(set.pictures || []),
  ...(set.artless || []).filter(id => art && art.has(id)).map(artUrl),
].slice(0, 3);

// The three sets somebody is closest to finishing.
export function collecting(mine, sets) {
  const known = byCode(sets);
  return mine.filter(m => m.ownedUnique < m.totalCards).slice(0, 3).map(m => asOwn(m, known.get(codeOf(m.setId))));
}

// What a page says in place of an empty list of sets, as a translation key. A game whose card
// list never arrived (a new game, or a source that is down) has nothing for a search to match.
export function emptySetsKey({ mine = [], sets = [], typed = '', startedOnly = false }) {
  if (startedOnly && !typed) return 'sets.noOwnedSets';
  return sets.length || mine.length ? 'sets.noSetMatches' : 'sets.noList';
}

export const SET_SORTS = ['newest', 'oldest', 'name', 'percent'];

// The page's sets: all of the game's with what is owned of each, and the user's own that
// the list lacks (another language's), or only those with cards of theirs in them.
export function setsShown({ mine = [], sets = [], typed = '', sort = 'newest', startedOnly = false }) {
  const known = byCode(sets);
  const own = mine.map(m => asOwn(m, known.get(codeOf(m.setId))));
  const have = new Set(own.map(s => s.code));
  const rest = startedOnly ? [] : sets.filter(s => !have.has(codeOf(s.id)))
    .map(s => ({ id: s.id, name: s.name, owned: 0, total: s.printed_total || s.total || 0, percent: 0, year: year(s), date: String(s.release_date || ''), code: codeOf(s.id), other: s.ptcgo_code, symbols: symbolsOf(s), cards: cardsOf(s) }));
  const line = fold(typed);
  const all = [...own, ...rest].filter(s => !line || [s.name, s.code, s.other].some(n => fold(n).includes(line)));
  const newest = (a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name);
  const orders = {
    newest,
    oldest: (a, b) => (!a.date - !b.date) || a.date.localeCompare(b.date) || a.name.localeCompare(b.name),
    name: (a, b) => a.name.localeCompare(b.name),
    percent: (a, b) => b.percent - a.percent || newest(a, b),
  };
  return all.sort(orders[sort] || newest);
}
