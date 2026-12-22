import { useState } from 'react';
import { useCurrentGame, useShownGames } from './currentGame.js';

// Things kept together that can be of several games: a list, a box in storage. In one
// game only its own are shown, until everything is asked for; in All games always all of
// them. Those of a game that is switched off stay out of sight either way.

// How many there are of each game shown, in the games' order.
export const countGames = (items, gameOf, games, size = () => 1) => Object.fromEntries(
  games.map(game => [game, items.reduce((n, item) => n + (gameOf(item) === game ? size(item) : 0), 0)]).filter(([, n]) => n > 0),
);

// `one` is the game of a thing that is of one game only: nothing is left out of that.
// `bar` is what MixedBar needs, or null where there is nothing to say.
export function useMixedGames(items, gameOf, { one = null, size } = {}) {
  const game = useCurrentGame();
  const games = useShownGames();
  const [everything, setEverything] = useState(false);
  if (one) return { shown: items, isOther: () => false, bar: null };
  const inSight = items.filter(item => games.includes(gameOf(item)));
  const counts = countGames(inSight, gameOf, games, size);
  return {
    shown: game && !everything ? inSight.filter(item => gameOf(item) === game) : inSight,
    isOther: (item) => !!game && gameOf(item) !== game,
    bar: game && Object.keys(counts).some(other => other !== game) ? { game, counts, everything, onChange: setEverything } : null,
  };
}
