import { gameLabel } from '../../utils/games';
import { useT } from '../../utils/i18n';

// The card in front of the camera looks like one of another game (backend/src/cvScan.js
// lookElsewhere): says which, and goes on scanning in it.
export default function OtherGame({ game, onSwitch }) {
  const { t } = useT();
  const name = gameLabel(game, true);
  return (
    <div className="other-game" role="status">
      <span className="game-tile" data-game={game} aria-hidden="true">{name[0]}</span>
      <strong>{t('scan.looksLike', { game: name })}</strong>
      <button type="button" className="btn btn-primary" onClick={() => onSwitch(game)}>{t('scan.switchTo', { game: name })}</button>
    </div>
  );
}
