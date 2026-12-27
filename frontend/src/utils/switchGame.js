import { setCurrentGame } from './currentGame.js';
import { hasBoosters } from './games.js';
import { currentPath, forgetSubViews, navigate, navigateUp } from './router.js';
import { parseFindParam, parseRoute, routePath } from './routes.js';

// What is open in these tabs is of one game, but for a list or a container of any (and
// a tag, or the trash).
const OF_ONE_GAME = ['sets', 'deckbuilder', 'collection', 'storage', 'find', 'numbers', 'precons', 'packs', 'sealed'];
const CAN_BE_OF_ANY = ['collection', 'storage'];
export const forgetOpened = () => forgetSubViews(OF_ONE_GAME);

// The game of what is on screen (useAdoptGame.js), or null for one of any.
let shownGame = null;
export const setShownGame = (game) => { shownGame = game; };

// Change the game from the menu at the top ('' for All games). An open deck, set, list
// or container gives way to the page it was opened from, and a search is made again in
// the new game. All games keeps what is open, and so does a list or a container of any
// game, which goes on to show its cards of the new one.
export function switchGame(game) {
  const { tab, param } = parseRoute(currentPath()) || {};
  forgetOpened();
  if (game && param && OF_ONE_GAME.includes(tab)) {
    if (tab === 'find') navigate(routePath(tab, { ...parseFindParam(param), game }));
    else if (!CAN_BE_OF_ANY.includes(tab) || shownGame) navigateUp(routePath(tab));
  }
  // Not a page of every game's (App.jsx).
  if (tab === 'sealed' && !hasBoosters(game)) navigate(routePath('dashboard'));
  setCurrentGame(game);
}
