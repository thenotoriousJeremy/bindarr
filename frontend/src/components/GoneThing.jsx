import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { daysAgo } from '../utils/daysAgo';
import { parseSqliteUtc, runUndo, undoSaid } from '../utils/undo';
import { useApi } from '../utils/useApi';
import { useT } from '../utils/i18n';

// In the place of a deck or a list that is not there: from the trash, where it still is,
// it can be put back. `kind` and `id` are what the address asked for, `all` the button to
// the others.
export default function GoneThing({ kind, id, all, onAll, onBack, showToast }) {
  const { t, locale } = useT();
  const [busy, setBusy] = useState(false);
  const { data, error } = useApi('/api/collection/trash');
  if (!data && !error) return <div className="spinner" />;
  const item = data?.items?.find(one => one.kind === kind && String(one.item_id) === String(id));
  const putBack = async () => {
    setBusy(true);
    const undo = { kind: 'trash', batch: item.batch_id };
    const result = await runUndo(undo);
    showToast(...undoSaid(t, undo, result));
    setBusy(false);
    if (result.ok) onBack();
  };
  const when = item && parseSqliteUtc(item.deleted_at);
  return (
    <div className="glass-panel gone-thing">
      <h2>{t(item ? `gone.${kind}` : 'gone.nothing')}</h2>
      <p>{item ? t('gone.inTrash', { name: item.name, when: when ? daysAgo(when, locale) : '' }) : t('gone.nothingText')}</p>
      <div>
        {item && <button type="button" className="btn btn-primary" disabled={busy} onClick={putBack}><RotateCcw size={16} aria-hidden="true" /> {t('trash.putBack')}</button>}
        <button type="button" className="btn btn-secondary" onClick={onAll}>{all}</button>
      </div>
    </div>
  );
}
