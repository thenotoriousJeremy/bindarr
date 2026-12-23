import { saveFile } from './saveFile';

// These copies as a file: the spreadsheet the full export in Settings writes.
export async function exportCopies(ids, { showToast, t }) {
  try {
    // eslint-disable-next-line no-restricted-syntax -- the answer is a file
    const res = await fetch('/api/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry_ids: ids }),
    });
    if (!res.ok) { showToast(t('settings.errExport'), { error: true }); return; }
    await saveFile(await res.blob(), 'bindarr_collection_filtered.csv');
  } catch (err) {
    console.error(err);
    showToast(t('settings.errExportGeneric'), { error: true });
  }
}
