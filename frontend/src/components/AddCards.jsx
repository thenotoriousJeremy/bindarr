import { memo, useState, useLayoutEffect, Suspense } from 'react';
import { Upload, PackageOpen } from 'lucide-react';
import CardSearch from './CardSearch';
import DemoNotice from './add/DemoNotice';
import { useT } from '../utils/i18n';
import { lazyWithReload } from '../utils/lazyWithReload';
import { offersPrecons } from '../utils/games';
import { useCurrentGame } from '../utils/currentGame';
import ImportListDialog from './ImportListDialog';

const PreconImportModal = lazyWithReload(() => import('./PreconImportModal'));
const ImportPreviewModal = lazyWithReload(() => import('./ImportPreviewModal'));

// A whole list at once, for someone who came here to add cards and has them
// written down already: the same import and precon picker Settings has (people
// looked for them here, not there). A card list only; a full backup is restored
// from Settings, since it replaces rather than merges. The list is previewed first
// and imported only once the person confirms. `dialog` is which of the two is open
// ('import', 'precon' or null).
function ImportShortcuts({ dialog, setDialog, showToast, onDataChanged }) {
  const { t } = useT();
  const [importFile, setImportFile] = useState(null);
  const showPrecon = offersPrecons(useCurrentGame());

  const linkStyle = { display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem', padding: '0.3rem 0.65rem', cursor: 'pointer', margin: 0 };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.8rem' }}>
      {dialog === 'precon' && (
        <Suspense fallback={null}>
          <PreconImportModal onClose={() => setDialog(null)} showToast={showToast} onImported={onDataChanged} />
        </Suspense>
      )}
      {dialog === 'import' && (
        <ImportListDialog onClose={() => setDialog(null)} onRead={(list) => { setDialog(null); setImportFile(list); }} showToast={showToast} />
      )}
      {importFile && (
        <Suspense fallback={null}>
          <ImportPreviewModal file={importFile} onClose={() => setImportFile(null)} showToast={showToast} onImported={onDataChanged} />
        </Suspense>
      )}
      <span>{t('addCards.haveList')}</span>
      <button type="button" className="btn btn-secondary" style={linkStyle} title={t('addCards.importFileHint')} onClick={() => setDialog('import')}>
        <Upload size={14} />
        <span>{t('addCards.importFile')}</span>
      </button>
      {showPrecon && (
        <button type="button" className="btn btn-secondary" style={linkStyle} title={t('precon.hint')} onClick={() => setDialog('precon')}>
          <PackageOpen size={14} />
          <span>{t('precon.open')}</span>
        </button>
      )}
    </div>
  );
}

// Another game starts the search afresh.
function AddCards({ onAddSuccess, onDataChanged, showToast, setActiveTab, addLaunch, onAddLaunchHandled }) {
  const game = useCurrentGame();
  const [dialog, setDialog] = useState(null);
  // How often typing numbers was asked for from the header, in this game.
  const [rapid, setRapid] = useState(0);
  const [rapidGame, setRapidGame] = useState(game);
  if (rapidGame !== game) { setRapidGame(game); setRapid(0); }

  // One of the header's "+ Add" ways (AddMenu.jsx). The form it leads to stays as it is;
  // before paint, so the last one does not show.
  useLayoutEffect(() => {
    if (!addLaunch) return;
    const { way } = addLaunch;
    if (way === 'rapid') setRapid(n => n + 1);
    if (way === 'import' || way === 'precon') setDialog(way);
    onAddLaunchHandled();
  }, [addLaunch, onAddLaunchHandled]);

  // Demo build has no backend: live card search can't work, so show a notice
  // instead of a broken UI.
  if (import.meta.env.VITE_DEMO) return <DemoNotice />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <ImportShortcuts key={`list:${game}`} dialog={dialog} setDialog={setDialog} showToast={showToast} onDataChanged={onDataChanged || onAddSuccess} />

      <CardSearch key={game} startRapid={rapid} onAddSuccess={onAddSuccess} onDataChanged={onDataChanged} showToast={showToast} setActiveTab={setActiveTab} />
    </div>
  );
}

// Memoized: App re-renders on every toast, and its props here are stable.
export default memo(AddCards);
