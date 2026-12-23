import { useEffect, useRef } from 'react';
import { adoptGame, currentGame, setCurrentGame, subscribeCurrentGame } from './currentGame';
import { currentPath, getNav, navigateUp } from './router';
import { parseRoute, routePath } from './routes';
import { forgetOpened, setShownGame, switchGame } from './switchGame';
import { gameLabel } from './games';
import { dismissToast, getToast, showToast } from './toast';
import { useT } from './i18n';

const SAID_MS = 12000;

// "Switched to Magic for this search", with the way back to the game before. It goes once
// the game is changed again.
export function saySwitched(t, { game, before, what, back }) {
  showToast(t(`game.switchedFor.${what}`, { game: gameLabel(game, true) }), {
    duration: SAID_MS, actionLabel: t('game.backTo', { game: gameLabel(before, true) }), onAction: back,
  });
  const { id } = getToast();
  const stop = subscribeCurrentGame(() => {
    if (currentGame() === game) return;
    stop();
    dismissToast(id);
  });
}

// A page showing something of one game puts the app in that game, so the search box and
// the other pages go with it. When that changes the game, a message says so and offers
// the way back. `game` is null until it is known; `what` picks the message: 'deck',
// 'set', 'list', 'box', 'trade', 'search' or 'card'.
export function useAdoptGame(active, game, what) {
  const { t } = useT();
  const say = useRef(null);
  say.current = (before) => {
    const path = currentPath();
    const from = getNav().state()?.from;
    const back = () => {
      if (currentPath() !== path) { switchGame(before); return; }
      navigateUp(from || routePath(parseRoute(path)?.tab));
      forgetOpened();
      setCurrentGame(before);
    };
    saySwitched(t, { game, before, what, back });
  };

  useEffect(() => {
    if (!active || !game) return undefined;
    setShownGame(game);
    const before = adoptGame(game);
    if (before) {
      forgetOpened();
      say.current(before);
    }
    return () => setShownGame(null);
  }, [active, game]);
}
