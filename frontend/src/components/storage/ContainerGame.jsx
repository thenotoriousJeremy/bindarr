import { gameLabel } from '../../utils/games';
import { useOneGame, useShownGames } from '../../utils/currentGame';
import { useT } from '../../utils/i18n';
import GameChips from '../GameChips';

// Whether a container is for the cards of one game or of any ('any'). The one game is
// the app's; in All games it is picked here. With one game shown there is nothing to ask.
// `leaving` is how many cards of other games it holds that would have to go.
export default function ContainerGame({ value, onChange, leaving = 0 }) {
  const { t } = useT();
  const [game, pickGame] = useOneGame();
  const several = useShownGames().length > 1;
  const any = value === 'any';
  if (!several && (any || value === game)) return null;
  return (
    <div className="container-game">
      <input type="checkbox" id="letOthersIn" checked={any} onChange={(e) => onChange(e.target.checked ? 'any' : game)} />
      <label htmlFor="letOthersIn">
        <strong>{t('container.letOthersIn')}</strong>
        <span>
          {any ? t('container.takesAny') : t('container.takesOne', { game: gameLabel(value, true) })}
          {leaving > 0 && ` · ${t('container.othersLeave', { count: leaving })}`}
        </span>
      </label>
      {!any && pickGame && <GameChips value={value} onChange={onChange} />}
    </div>
  );
}
