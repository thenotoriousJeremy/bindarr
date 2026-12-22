import { useShownGames } from '../utils/currentGame';
import { gameLabel } from '../utils/games';
import { formatCount } from '../utils/translate';
import { useT } from '../utils/i18n';

// Which game a page is of, on a page that needs one, while the app is in All games
// (utils/currentGame.js useOneGame). `counts` puts a number beside some of them.
export default function GameChips({ value, onChange, counts = {} }) {
  const { t } = useT();
  return (
    <div className="finder-chips game-chips" role="group" aria-label={t('finder.game')}>
      {useShownGames().map(game => (
        <button key={game} type="button" className="finder-chip" aria-pressed={game === value} onClick={() => onChange(game)}>
          {gameLabel(game, true)}{counts[game] > 0 && <b>{formatCount(counts[game])}</b>}
        </button>
      ))}
    </div>
  );
}
