import { useState } from 'react';
import { Download } from 'lucide-react';
import { useT } from '../utils/i18n';
import { saveFile } from '../utils/saveFile';

// Download these copies, as the same CSV the full export in Settings writes (POST /api/export). `entryIds` may be
// a function so the ids are read at click time, not on every render.
export default function ExportButton({ entryIds, showToast, style, disabled = false }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    const ids = typeof entryIds === 'function' ? entryIds() : entryIds;
    if (!ids || ids.length === 0) { showToast && showToast(t('lists.exportNothing')); return; }
    setBusy(true);
    try {
      // eslint-disable-next-line no-restricted-syntax -- the answer is a file
      const res = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry_ids: ids }),
      });
      if (!res.ok) { showToast && showToast(t('settings.errExport')); return; }
      await saveFile(await res.blob(), 'bindarr_collection_filtered.csv');
    } catch (err) {
      console.error(err);
      showToast && showToast(t('settings.errExportGeneric'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button type="button" className="btn btn-secondary" onClick={run} disabled={busy || disabled} title={t('cards.exportHint')}
      style={{ fontSize: '0.72rem', padding: '0.3rem 0.6rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem', ...style }}>
      <Download size={13} /> {t('cards.export')}
    </button>
  );
}
