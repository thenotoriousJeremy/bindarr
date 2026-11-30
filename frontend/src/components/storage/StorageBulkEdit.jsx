import { useState } from 'react';
import { useT } from '../../utils/i18n';
import { useTags } from '../../utils/useTags';
import BulkEditDialog from '../BulkEditDialog';
import SellCopiesDialog from '../SellCopiesDialog';

// "Edit…" and "Sell…" for the copies picked in Storage (a container's pages or
// rows, or the Unsorted queue): the collection's Edit N copies dialog, so
// condition, finish, tags, price paid and the rest change here the same way, and
// its sale dialog, each with the same Undo.
export default function StorageBulkEdit({ rows, locations, onDone, showToast, style }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [selling, setSelling] = useState(false);
  const { tags, create, reload } = useTags();
  return (
    <>
      <button type="button" className="btn btn-primary" style={style} disabled={!rows.length} onClick={() => setOpen(true)}>
        {t('bulk.edit')}
      </button>
      <button type="button" className="btn btn-secondary" style={style} disabled={!rows.length} onClick={() => setSelling(true)}>
        {t('sale.sell')}
      </button>
      {open && (
        <BulkEditDialog
          rows={rows}
          locations={locations}
          tags={tags}
          onCreateTag={create}
          showToast={showToast}
          onClose={() => setOpen(false)}
          onApplied={() => { reload(); onDone(); }}
        />
      )}
      {selling && (
        <SellCopiesDialog entryIds={rows.map(r => r.entry_id)} showToast={showToast}
          onClose={() => setSelling(false)} onDone={() => onDone()} />
      )}
    </>
  );
}
