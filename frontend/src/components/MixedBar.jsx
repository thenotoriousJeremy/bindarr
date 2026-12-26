import { gameLabel } from '../utils/games';
import { useT } from '../utils/i18n';

// Above cards that are kept together but are of several games (a list, a box): how many
// are of the game the app is in, how many of others, and the switch that shows those too.
// `counts` is how many there are of each game (utils/mixedGames.js), and `sentence` the
// text for the app's own, where they are not all cards.
export default function MixedBar({ game, counts, everything, onChange, sentence = 'game.mixed' }) {
  const { t } = useT();
  const others = Object.entries(counts).filter(([other, n]) => other !== game && n > 0);
  if (!others.length) return null;
  const name = gameLabel(game, true);
  return (
    <div className="mixed-bar">
      <p>
        {[t(sentence, { count: counts[game] || 0, game: name }), ...others.map(([other, n]) => t('game.mixedOf', { n, game: gameLabel(other, true) }))].join(' · ')}
      </p>
      <div className="sub-nav-tabs" role="group" aria-label={t('game.mixedShow')}>
        {[[false, name], [true, t('game.all')]].map(([value, label]) => (
          <button key={label} type="button" className={`sub-nav-tab ${everything === value ? 'active' : ''}`} aria-pressed={everything === value} onClick={() => onChange(value)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
