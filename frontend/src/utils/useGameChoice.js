import { useEffect, useRef } from 'react';
import { currentGame, useShownGames } from './currentGame';
import { switchGame } from './switchGame';
import { setGameEnabled } from './games';
import { saveUiPrefs, storedPrefs } from './uiPrefs';
import { apiErrorText } from './apiError';
import { useT } from './i18n';

// The games shown, and choose(game, on) to change that: here at once, and on the
// account. A save that fails says so and leaves this browser's choice as it is. Turning
// off the game the app is in goes on to another.
export function useGameChoice({ user, onUpdateUser, showToast }) {
  const { t } = useT();
  const shown = useShownGames();
  // The newest user, for a save that answers after another change.
  const latest = useRef(user);
  useEffect(() => { latest.current = user; }, [user]);
  const choose = (game, on) => {
    const before = currentGame();
    if (!setGameEnabled(game, on)) { showToast(t('prefs.lastGameKept')); return; }
    if (currentGame() !== before) switchGame(currentGame());
    saveUiPrefs(user, storedPrefs(['hidden_games', 'shown_games']))
      .then(ui_prefs => { if (ui_prefs) onUpdateUser({ ...latest.current, ui_prefs }); })
      .catch(err => showToast(apiErrorText(t, err.body, 'common.errSave'), { error: true }));
  };
  return [shown, choose];
}
