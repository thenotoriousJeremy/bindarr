import { useT } from '../../utils/i18n';
import GameChoices from '../GameChoices';

// The games. Which of them the app opens in is not asked: the one used last.
export default function GamesSection({ user, onUpdateUser, showToast }) {
  const { t } = useT();
  return (
    <div className="glass-panel look-panel">
      <h3>{t('settings.games')}</h3>
      <div>
        <p>{t('game.which')}</p>
        <GameChoices user={user} onUpdateUser={onUpdateUser} showToast={showToast} />
        <p>{t('game.whichKept')}</p>
      </div>
    </div>
  );
}
