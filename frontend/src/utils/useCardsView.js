import { useEffect, useState } from 'react';
import { DISPLAY, FILTERS, displayOf, readView, sameView } from './cardsView.js';
import { currentGame } from './currentGame.js';
import { loadStoredUser } from './storedUser.js';

// Each game has its own: the sets and rarities of one say nothing in another. Before
// that there was one for all, which a game starts from.
const everyKey = () => `bindarr_collection_view_${(loadStoredUser() || {}).id || 'anon'}`;
function stored(key) {
  try { return JSON.parse(localStorage.getItem(key) || localStorage.getItem(everyKey())); } catch { return null; }
}

// What is asked of the cards on the page, and how they are drawn. All my cards keeps
// both between visits, in this browser. Going to a tag, or to what is for trade, starts
// with nothing filtered, so what the left column counts is what is there. A saved view
// brings its own filters and its own look, and leaving it brings the usual look back.
//
// `scope` is the page (cardsView.js parseScope) and `saved` the views there are, or
// undefined until they are read. Answers { view, set, clear, changed }: `set` takes the
// fields that change, and `changed` is whether a saved view is no longer as it was saved.
//
// `ask` are filters another page sent someone here with (Home's bars), or null: they take
// the place of the ones that were on.
export function useCardsView(scope, saved, ask) {
  const [key] = useState(() => `${everyKey()}_${currentGame() || 'all'}`);
  const [state, setState] = useState(() => {
    const view = readView(stored(key));
    return { at: scope.kind === 'all' ? 'all/' : null, view, look: displayOf(view) };
  });
  const at = `${scope.kind}/${scope.id ?? ''}`;
  const own = scope.kind === 'view' ? saved?.find(v => v.id === scope.id) : null;
  const reads = scope.kind !== 'view' || !!own;

  let now = state;
  if (state.at !== at && reads) {
    now = { ...state, at, look: state.look, view: own ? readView(own.config) : { ...FILTERS, ...state.look } };
    setState(now);
  }

  if (ask && now.ask !== ask) {
    now = { ...now, ask, view: { ...FILTERS, ...now.look, ...ask } };
    setState(now);
  }

  const { view } = now;
  useEffect(() => {
    if (own || !reads) return;
    try { localStorage.setItem(key, JSON.stringify(scope.kind === 'all' ? view : { ...FILTERS, ...displayOf(view) })); } catch { /* private mode: not remembered */ }
  }, [key, own, reads, scope.kind, view]);

  const set = (change) => setState(s => {
    const next = { ...s.view, ...change };
    return { ...s, view: next, look: s.at?.startsWith('view/') ? s.look : displayOf(next) };
  });
  return { view: reads ? view : { ...FILTERS, ...DISPLAY }, set, clear: () => set(FILTERS), changed: !!own && !sameView(own.config, view) };
}
