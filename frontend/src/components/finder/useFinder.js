import { useMemo } from 'react';
import { askServer, useAnswer, useOwnCards } from './useAnswer';
import { elsewhereUrl, findUrl, foundNothing, printingRow, printingsUrl, recentOf, recentShown, sectionsOf } from '../../utils/finder';
import { enabledGames } from '../../utils/games';
import { getCurrency } from '../../utils/formatPrice';

const TYPING = 90;    // ms after the last letter
const MOVING = 140;   // ms on a name before its printings are asked for
const PRINTINGS = 8;

// Nothing in this game: how many cards the line finds in each of the others.
export function useElsewhere(on, q, game) {
  const others = enabledGames().filter(g => g !== game);
  const { answer, settled } = useAnswer(on && others.length ? [q, ...others].join('\n') : null, (deep, signal) => askServer(elsewhereUrl(q, others), signal));
  return (settled && answer?.games) || [];
}

// What the search box finds, as it is typed (utils/finder.js has the shapes). `on`:
// the panel is open. `picked` and `sort` say which name's printings to show, and in
// what order; `stamp` asks again when something changed.
export function useFinder({ on, game, line, owner, offline, phone, picked, sort, stamp }) {
  const q = line.trim();
  const empty = !q;
  const common = { game, lang: 'en', currency: getCurrency() };
  const ownCards = useOwnCards(offline);

  // The empty box offers what was searched last, read again each time it is opened.
  const remembered = useMemo(() => (on && empty ? recentShown(recentOf(owner, game)) : []), [on, empty, owner, game]);
  const recent = remembered.map(x => x.id).filter(Boolean);

  const main = useAnswer(
    on ? [game, offline, phone, q, ...recent].join('\n') : null,
    (deep, signal) => (offline
      ? ownCards(game).then(own => own.find(q))
      : askServer(findUrl({ ...common, q, have: phone ? 4 : 3, limit: 6, deep, recent }), signal)),
    { stamp, wait: empty ? 0 : TYPING },
  );
  // The last answer stays while the next is on its way, unless it is about something else.
  const answer = main.answer && main.answer.game === game && !main.answer.q.trim() === empty ? main.answer : null;

  // One name's printings: the first name's come with the answer. A phone shows them
  // in place of the names, so only once one is picked.
  const names = answer?.names?.rows || [];
  const name = names.some(n => n.name === picked) ? picked : (!phone && names[0]?.name) || null;
  const given = sort === 'cheap' && answer?.printings?.name === name;
  const more = useAnswer(
    on && name && !given ? [game, name, sort, q].join('\n') : null,
    (deep, signal) => askServer(printingsUrl({ ...common, q, name, sort, limit: PRINTINGS, deep }), signal),
    { stamp, wait: MOVING },
  );
  const found = given ? answer.printings : more.answer?.printings?.name === name ? more.answer.printings : null;
  const printings = name && {
    name, rows: (found?.rows || []).slice(0, PRINTINGS).map(printingRow), total: found?.total ?? null,
    asking: given ? !!answer.asking : !more.settled || !!more.answer?.asking,
  };

  // Nothing here has the words, or only some of them: another game may.
  const elsewhere = useElsewhere(on && !!answer && main.settled && !offline && (!!answer.fix || foundNothing(answer)), q, game);
  const sections = sectionsOf(answer, remembered);
  if (elsewhere.length) sections.unshift({ key: 'elsewhere', rows: elsewhere.map(x => ({ id: `game|${x.game}`, kind: 'game', ...x })) });
  return { answer, error: main.error, settled: main.settled, answered: main.answered, sections, printings };
}
