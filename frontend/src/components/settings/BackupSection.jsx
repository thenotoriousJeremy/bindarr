import { useRef, useState } from 'react';
import { Database, Download, Upload, ListPlus, PackageOpen } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { readFileText, EXPORT_APPS } from '../../utils/collectionImport';
import { fullBackup, restoreBackup } from '../../utils/fullBackup';
import { goToTab } from '../../utils/router';
import { preconGames } from '../../utils/games';
import { saveFile } from '../../utils/saveFile';
import { isDemo, isDeviceMode } from '../../apiBase';
import { backupSavedAt, noteBackupSaved } from '../../utils/backupNote';
import DeviceBackupNote from '../../device/DeviceBackupNote';

// Backups, and the collection as a file for another app or a spreadsheet.
export default function BackupSection({ showToast, onDataChanged }) {
  const { t } = useT();
  const dataChanged = () => { if (onDataChanged) onDataChanged(); };

  const [savedAt, setSavedAt] = useState(backupSavedAt);
  const handleFullBackup = async () => {
    try {
      // eslint-disable-next-line no-restricted-syntax -- a file to save, not JSON to read
      const response = await fetch('/api/backup');
      if (!response.ok) {
        showToast(t('settings.errExport'), { error: true });
        return;
      }
      const saved = await saveFile(await response.blob(), `bindarr_backup_${new Date().toISOString().slice(0, 10)}.json`);
      // Only the phone's own collection is what the note under it is about.
      if (saved !== false && isDeviceMode() && !isDemo()) { noteBackupSaved(); setSavedAt(backupSavedAt()); }
    } catch (err) {
      console.error(err);
      showToast(t('settings.errExport'), { error: true });
    }
  };

  // The app the "Export for another app" button writes for.
  const [exportApp, setExportApp] = useState(EXPORT_APPS[0].id);

  // One put back replaces what the account has. A list of cards is added to it instead,
  // and has a page of its own.
  const backupFile = useRef(null);
  const putBack = async (e) => {
    const [file] = e.target.files;
    if (!file) return;
    e.target.value = '';
    let backup;
    try {
      backup = fullBackup(await readFileText(file));
    } catch {
      showToast(t('settings.errReadFile'), { error: true });
      return;
    }
    if (backup) await restoreBackup(backup, file.name, { t, showToast, done: dataChanged });
    else showToast(t('settings.notBackup', { file: file.name }), { actionLabel: t('importer.pageTitle'), onAction: () => goToTab('import') });
  };

  // `app`: another app's layout (EXPORT_APPS), instead of Bindarr's own.
  const handleExport = async (format, app = null) => {
    try {
      // eslint-disable-next-line no-restricted-syntax -- a file to save, not JSON to read
      const response = await fetch(`/api/export?format=${format}${app ? `&ecosystem=${encodeURIComponent(app)}` : ''}`);
      if (!response.ok) {
        showToast(t('settings.errExport'), { error: true });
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
      showToast(t('settings.errExport'), { error: true });
    }
  };

  return (
    <>
      <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
          <Database size={20} style={{ color: 'var(--accent-blue)' }} />
          <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('settings.backupTitle')}</h3>
        </div>

        <div style={{ background: 'var(--surface-1)', border: '1px solid var(--border-glass)', padding: '0.75rem 1rem', borderRadius: 'var(--radius-sm)', fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: '1.4' }}>
          {t('settings.backupHint')} {t('settings.fullBackupHint')}
        </div>
        {isDeviceMode() && !isDemo() && <DeviceBackupNote savedAt={savedAt} />}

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

          <button
            type="button"
            onClick={() => backupFile.current.click()}
            className="btn btn-secondary"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
          >
            <Upload size={14} />
            <span>{t('settings.importBackup')}</span>
          </button>
          <input ref={backupFile} type="file" accept=".json,application/json" onChange={putBack} hidden />
          <button
            type="button"
            onClick={() => goToTab('import')}
            className="btn btn-secondary"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
          >
            <ListPlus size={14} />
            <span>{t('importer.pageTitle')}</span>
          </button>
          {/* A boxed Magic product, by name: MTGJSON's precon and Secret Lair lists. */}
          {preconGames().length > 0 && (
            <button
              type="button"
              onClick={() => goToTab('precons')}
              className="btn btn-secondary"
              title={t('precon.hint')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
            >
              <PackageOpen size={14} />
              <span>{t('precon.pageTitle')}</span>
            </button>
          )}
        </div>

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
            <span>{t('common.download')}</span>
          </button>
        </div>
      </div>
    </>
  );
}
