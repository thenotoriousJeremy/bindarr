import { useState } from 'react';
import { Database, Download, Upload, PackageOpen } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { apiErrorText } from '../../utils/apiError';
import { backupForUpload } from '../../utils/backupUpload';
import { importFormatFor, readFileText, EXPORT_APPS } from '../../utils/collectionImport';
import { preconGames } from '../../utils/games';
import { saveFile } from '../../utils/saveFile';
import { sendJson, ApiError } from '../../utils/request';
import PreconImportModal from '../PreconImportModal';
import ImportPreviewModal from '../ImportPreviewModal';

// Backups, card-list import and export.
export default function BackupSection({ user, showToast, onDataChanged }) {
  const { t } = useT();
  const dataChanged = () => { if (onDataChanged) onDataChanged(); };
  const [showPrecons, setShowPrecons] = useState(false);

  // A full backup (GET /api/backup): the whole account, not a card list. Restoring
  // one is also how a collection moves between installs, a phone's included.
  const handleFullBackup = async () => {
    try {
      // eslint-disable-next-line no-restricted-syntax -- a file to save, not JSON to read
      const response = await fetch('/api/backup');
      if (!response.ok) {
        showToast(t('settings.errExport'));
        return;
      }
      await saveFile(await response.blob(), `bindarr_backup_${new Date().toISOString().slice(0, 10)}.json`);
    } catch (err) {
      console.error(err);
      showToast(t('settings.errExportGeneric'));
    }
  };

  const restoreBackup = async (backup, fileName) => {
    if (!window.confirm(t('settings.confirmRestore', { file: fileName }))) return;
    showToast(t('settings.restoring'));
    try {
      const { data: result } = await sendJson('/api/backup/restore', 'POST', { backup: backupForUpload(backup, user?.role) });
      const restored = t('settings.restoreOk', { cards: result.cards, locations: result.locations, decks: result.decks });
      // An older backup's wishlist rows are wanted cards: they went on the Wishlist.
      showToast([
        restored,
        result.wishlisted > 0 && t('settings.restoreWishlisted', { count: result.wishlisted }),
        result.friends > 0 && t('friends.restored', { count: result.friends }),
        result.friends_kept && t('friends.restoreKept'),
      ].filter(Boolean).join(' '));
      dataChanged();
    } catch (err) {
      console.error(err);
      const error = err instanceof ApiError ? apiErrorText(t, err.body, 'settings.unknownError') : err.message;
      showToast(t('settings.restoreFailed', { error }));
    }
  };

  // A card list being imported: previewed first (ImportPreviewModal), imported
  // once the person confirms.
  const [importFile, setImportFile] = useState(null);
  // The app the "Export for another app" button writes for.
  const [exportApp, setExportApp] = useState(EXPORT_APPS[0].id);

  const handleImportFile = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';

    const format = importFormatFor(file.name);
    let fileData;
    try {
      fileData = await readFileText(file);
    } catch {
      showToast(t('settings.errReadFile'));
      return;
    }
    // The one Import button takes full backups too: they announce themselves,
    // and they restore rather than merge, so they get their own warning.
    if (format === 'json') {
      let parsed = null;
      try { parsed = JSON.parse(fileData); } catch { /* the import route reports it */ }
      if (parsed && parsed.format === 'bindarr-backup') {
        await restoreBackup(parsed, file.name);
        return;
      }
    }
    setImportFile({ name: file.name, format, data: fileData });
  };

  // `app`: another app's layout (EXPORT_APPS), instead of Bindarr's own.
  const handleExport = async (format, app = null) => {
    try {
      // eslint-disable-next-line no-restricted-syntax -- a file to save, not JSON to read
      const response = await fetch(`/api/export?format=${format}${app ? `&ecosystem=${encodeURIComponent(app)}` : ''}`);
      if (!response.ok) {
        showToast(t('settings.errExport'));
        return;
      }
      const blob = await response.blob();
      // A Magic app's layout holds the Magic copies only, which may be none.
      if (app && blob.size === 0) {
        showToast(t('importer.exportNothing', { app: (EXPORT_APPS.find(a => a.id === app) || {}).name || app }));
        return;
      }
      await saveFile(blob, app ? `bindarr_collection_${app}.csv` : `bindarr_collection.${format === 'json' ? 'json' : 'csv'}`);
    } catch (err) {
      console.error(err);
      showToast(t('settings.errExportGeneric'));
    }
  };

  return (
    <>
      {showPrecons && <PreconImportModal onClose={() => setShowPrecons(false)} showToast={showToast} onImported={dataChanged} />}
      {/* Out here, not in the backup panel: a glass panel's backdrop-filter makes it
          the box a fixed overlay is placed in, so the dialog was drawn inside it. */}
      {importFile && <ImportPreviewModal file={importFile} onClose={() => setImportFile(null)} onImported={dataChanged} showToast={showToast} />}
      <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
          <Database size={20} style={{ color: 'var(--accent-red)' }} />
          <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('settings.backupTitle')}</h3>
        </div>

        <div style={{ background: 'rgba(255, 255, 255, 0.02)', border: '1px solid var(--border-glass)', padding: '0.75rem 1rem', borderRadius: 'var(--radius-sm)', fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: '1.4' }}>
          {t('settings.backupHint')} {t('settings.fullBackupHint')}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="btn btn-secondary"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
          >
            <Download size={14} />
            <span>{t('settings.exportCsv')}</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport('json')}
            className="btn btn-secondary"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
          >
            <Download size={14} />
            <span>{t('settings.exportJson')}</span>
          </button>
          <button
            type="button"
            onClick={handleFullBackup}
            className="btn btn-secondary"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
          >
            <Download size={14} />
            <span>{t('settings.exportFullBackup')}</span>
          </button>

          <label 
            className="btn btn-primary" 
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem', cursor: 'pointer', margin: 0 }}
          >
            <Upload size={14} />
            <span>{t('settings.importBackup')}</span>
            <input
              type="file"
              accept=".json,.csv,.txt"
              onChange={handleImportFile}
              style={{ display: 'none' }}
            />
          </label>
          {/* A boxed Magic product, by name: MTGJSON's precon and Secret Lair lists. */}
          {preconGames().length > 0 && (
            <button
              type="button"
              onClick={() => setShowPrecons(true)}
              className="btn btn-secondary"
              title={t('precon.hint')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
            >
              <PackageOpen size={14} />
              <span>{t('precon.open')}</span>
            </button>
          )}
        </div>

        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>{t('importer.formatsHint')}</div>

        {/* Another app's layout: identical copies on one line, a Magic app given the
            Magic copies only (utils/csvExporters on the server). */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
          <label htmlFor="settings-export-app" style={{ fontSize: '0.85rem', fontWeight: 600 }}>{t('importer.exportFor')}</label>
          <select
            id="settings-export-app"
            className="select-control"
            value={exportApp}
            onChange={(e) => setExportApp(e.target.value)}
            style={{ flex: '0 1 14rem' }}
          >
            {EXPORT_APPS.map(app => (
              <option key={app.id} value={app.id}>{app.magicOnly ? t('importer.magicOnlyApp', { app: app.name }) : app.name}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => handleExport('csv', exportApp)}
            className="btn btn-secondary"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
          >
            <Download size={14} />
            <span>{t('importer.exportDownload')}</span>
          </button>
        </div>
      </div>
    </>
  );
}
