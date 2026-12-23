// Picking a set by its name or code (components/SetPicker.jsx): which of a game's sets a
// typed line means. Pure; utils/useSetList.js asks the server for them.
import { fold } from '../../../shared/cardFind.mjs';
import { setCode } from './languages.js';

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
