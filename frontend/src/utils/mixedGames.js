import { useMemo, useState } from 'react';
import { useCurrentGame, useShownGames } from './currentGame.js';

// Things kept together that can be of several games: a list, a box in storage. In one
// game only its own are shown, until everything is asked for; in All games always all of
// them. Those of a game that is switched off stay out of sight either way.

const one = () => 1;

// How many there are of each game shown, in the games' order.
export function countGames(items, gameOf, games, size = one) {
  const counts = Object.fromEntries(games.map(game => [game, 0]));
  for (const item of items) if (gameOf(item) in counts) counts[gameOf(item)] += size(item);
  return Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
}

// `only` is the game of a thing that is of one game: nothing is left out of that. `bar`
// is what MixedBar needs, or null where there is nothing to say. `gameOf` and `size` (how
// many cards an item stands for) have to stay the same function from render to render.
export function useMixedGames(items, gameOf, { only = null, size = one } = {}) {
  const game = useCurrentGame();
  const games = useShownGames();
  const [everything, setEverything] = useState(false);
  const inSight = useMemo(() => items.filter(item => games.includes(gameOf(item))), [items, gameOf, games]);
  const counts = useMemo(() => countGames(inSight, gameOf, games, size), [inSight, gameOf, games, size]);
  const shown = useMemo(
    () => (game && !everything ? inSight.filter(item => gameOf(item) === game) : inSight),
    [inSight, gameOf, game, everything]
  );
  if (only) return { shown: items, isOther: () => false, bar: null };
  return {
    shown,
    isOther: (item) => (game ? gameOf(item) !== game : !games.includes(gameOf(item))),
    bar: game && Object.keys(counts).some(other => other !== game) ? { game, counts, everything, onChange: setEverything } : null,
  };
}
