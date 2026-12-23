import { memo } from 'react';
import { Upload, PackageOpen } from 'lucide-react';
import CardSearch from './CardSearch';
import DemoNotice from './add/DemoNotice';
import { useT } from '../utils/i18n';
import { offersPrecons } from '../utils/games';
import { useCurrentGame } from '../utils/currentGame';
import { goToTab } from '../utils/router';

// Another game starts the search afresh.
function AddCards({ onAddSuccess, showToast, setActiveTab }) {
  const { t } = useT();
  const game = useCurrentGame();

  // Demo build has no backend: live card search can't work, so show a notice
  // instead of a broken UI.
  if (import.meta.env.VITE_DEMO) return <DemoNotice />;

  const linkStyle = { display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem', padding: '0.3rem 0.65rem', cursor: 'pointer', margin: 0 };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.8rem' }}>
        <span>{t('addCards.haveList')}</span>
        <button type="button" className="btn btn-secondary" style={linkStyle} onClick={() => goToTab('import')}>
          <Upload size={14} />
          <span>{t('addCards.importFile')}</span>
        </button>
        {offersPrecons(game) && (
          <button type="button" className="btn btn-secondary" style={linkStyle} title={t('precon.hint')} onClick={() => goToTab('precons')}>
            <PackageOpen size={14} />
            <span>{t('addMenu.precon')}</span>
          </button>
        )}
      </div>

      <CardSearch key={game} onAddSuccess={onAddSuccess} showToast={showToast} setActiveTab={setActiveTab} />
    </div>
  );
}

// Memoized: App re-renders on every toast, and its props here are stable.
export default memo(AddCards);
