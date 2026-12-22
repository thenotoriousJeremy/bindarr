import { setCurrentGame } from './currentGame.js';
import { currentPath, forgetSubViews, navigate, navigateUp } from './router.js';
import { parseFindParam, parseRoute, routePath } from './routes.js';

// What is open in these tabs is of one game. A box in storage can hold any.
const OF_ONE_GAME = ['sets', 'deckbuilder', 'lists', 'find'];
export const forgetOpened = () => forgetSubViews(OF_ONE_GAME);

// The game of what is on screen (useAdoptGame.js), or null: a list can be of any.
let shownGame = null;
export const setShownGame = (game) => { shownGame = game; };

// Change the game from the menu at the top ('' for All games). An open deck, list or
// set gives way to the page it was opened from, and a search is made again in the new
// game. All games keeps what is open, and so does a list of any game, which goes on to
// show its cards of the new one.
export function switchGame(game) {
  const { tab, param } = parseRoute(currentPath()) || {};
  forgetOpened();
  if (game && param && OF_ONE_GAME.includes(tab)) {
    if (tab === 'find') navigate(routePath(tab, { ...parseFindParam(param), game }));
    else if (tab !== 'lists' || shownGame) navigateUp(routePath(tab));
  }
  setCurrentGame(game);
}
