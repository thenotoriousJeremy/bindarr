import { Square, SquareCheckBig } from 'lucide-react';
import { useGameChoice } from '../utils/useGameChoice';
import { GAMES } from '../utils/games';
import { useT } from '../utils/i18n';

// Every game there is, each in its own colors, and whether it is shown: the games
// dialog's list, and the one in Settings and in the setup.
export default function GameChoices({ user, onUpdateUser, showToast }) {
  const { t } = useT();
  const [shown, choose] = useGameChoice({ user, onUpdateUser, showToast });
  return (
    <div className="game-choices" role="group" aria-label={t('game.which')}>
      {GAMES.map(({ value, label }) => {
        const on = shown.includes(value);
        const Mark = on ? SquareCheckBig : Square;
        return (
          <button key={value} type="button" role="checkbox" aria-checked={on} className="game-row" data-game={value} onClick={() => choose(value, !on)}>
            <span className="game-row-name">{label}</span>
            <span className="game-row-on" aria-hidden="true"><Mark size={20} /> {t(on ? 'common.on' : 'common.off')}</span>
          </button>
        );
      })}
    </div>
  );
}
