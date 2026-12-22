import { useMemo } from 'react';
import { askServer, useAnswer, useOwnCards } from './useAnswer';
import { across, countsOf, elsewhereUrl, everyUrl, findUrl, foundNothing, printingRow, printingsUrl, recentOf, recentShown, sectionsOf } from '../../utils/finder';
import { useShownGames } from '../../utils/currentGame';
import { getCurrency } from '../../utils/formatPrice';

const TYPING = 90;    // ms after the last letter
const MOVING = 140;   // ms on a name before its printings are asked for
const PRINTINGS = 8;

// Nothing in this game: how many cards the line finds in each of the others.
export function useElsewhere(on, q, game) {
  const others = useShownGames().filter(g => g !== game);
  const { answer, settled } = useAnswer(on && others.length ? [q, ...others].join('\n') : null, (deep, signal) => askServer(elsewhereUrl(q, others), signal));
  return (settled && answer?.games) || [];
}

// In All games: how many cards the line finds in each, by game.
export function useCounts(on, q) {
  const games = useShownGames();
  const ask = { q, games, lang: 'en', currency: getCurrency(), have: 0, limit: 0 };
  const { answer, settled } = useAnswer(on ? [q, ...games].join('\n') : null, async (deep, signal) => countsOf((await askServer(everyUrl(ask), signal)).answers));
  return (settled && answer) || {};
}

// What the search box finds, as it is typed (utils/finder.js has the shapes). `on`:
// the panel is open. `game` is '' in All games, where each is looked through. `picked`
// and `sort` say which name's printings to show, and in what order; `beside` that the
// first name's are shown unasked, there being room beside the names. `stamp` asks again
// when something changed.
export function useFinder({ on, game, line, owner, offline, phone, beside, picked, sort, stamp }) {
  const q = line.trim();
  const empty = !q;
  const common = { q, lang: 'en', currency: getCurrency() };
  const ownCards = useOwnCards(offline);
  const games = useShownGames();

  // The empty box offers what was searched last, read again each time it is opened.
  const remembered = useMemo(() => (on && empty ? recentShown(recentOf(owner, game || 'all')) : []), [on, empty, owner, game]);
  const recent = remembered.map(x => x.id).filter(Boolean);

  const ofGame = (deep, signal) => (offline
    ? ownCards(game).then(own => own.find(q))
    : askServer(findUrl({ ...common, game, have: phone ? 4 : 3, limit: 6, deep, recent }), signal));
  const ofEvery = async (deep, signal) => {
    if (empty) return across(q, []);
    if (offline) return across(q, await Promise.all(games.map(g => ownCards(g).then(own => own.find(q, { have: 2 })))));
    return across(q, (await askServer(everyUrl({ ...common, games, deep }), signal)).answers);
  };
  const main = useAnswer(
    on ? [game || games, offline, phone, q, ...recent].join('\n') : null, game ? ofGame : ofEvery, { stamp, wait: empty ? 0 : TYPING },
  );
  // The last answer stays while the next is on its way, unless it is about something else.
  const answer = main.answer && (main.answer.game || '') === game && !main.answer.q.trim() === empty ? main.answer : null;

  // One name's printings: the first name's come with the answer. In place of the names,
  // they are shown once one is picked.
  const named = answer?.answers ? answer.answers.find(a => a.names?.rows.some(n => n.name === picked)) : answer;
  const names = named?.names?.rows || [];
  const name = names.some(n => n.name === picked) ? picked : (beside && names[0]?.name) || null;
  const given = sort === 'cheap' && named?.printings?.name === name;
  const more = useAnswer(
    on && name && !given ? [named.game, name, sort, q].join('\n') : null,
    (deep, signal) => askServer(printingsUrl({ ...common, game: named.game, name, sort, limit: PRINTINGS, deep }), signal),
    { stamp, wait: MOVING },
  );
  const found = given ? named.printings : more.answer?.printings?.name === name ? more.answer.printings : null;
  const of = !game && named && { game: named.game, words: named.words, chips: named.chips };
  const printings = name && {
    name, of: named, total: found?.total ?? null,
    rows: (found?.rows || []).slice(0, PRINTINGS).map(printingRow).map(r => (of ? { ...r, of } : r)),
    asking: given ? !!named.asking : !more.settled || !!more.answer?.asking,
  };

  // Nothing here has the words, or only some of them: another game may.
  const elsewhere = useElsewhere(on && !!game && !!answer && main.settled && !offline && (!!answer.fix || foundNothing(answer)), q, game);
  const sections = sectionsOf(answer, remembered);
  if (elsewhere.length) sections.unshift({ key: 'elsewhere', rows: elsewhere.map(x => ({ id: `game|${x.game}`, kind: 'game', ...x })) });
  return { answer, error: main.error, settled: main.settled, answered: main.answered, sections, printings };
}
