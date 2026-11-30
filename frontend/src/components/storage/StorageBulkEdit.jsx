import { useState } from 'react';
import { useT } from '../../utils/i18n';
import { useTags } from '../../utils/useTags';
import BulkEditDialog from '../BulkEditDialog';

// "Edit…" for the copies picked in Storage (a container's pages or rows, or the
// Unsorted queue): the collection's Edit N copies dialog, so condition, finish,
// tags, price paid and the rest change here the same way, with the same Undo.
export default function StorageBulkEdit({ rows, locations, onDone, showToast, style }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const { tags, create, reload } = useTags();
  return (
    <>
      <button type="button" className="btn btn-primary" style={style} disabled={!rows.length} onClick={() => setOpen(true)}>
        {t('bulk.edit')}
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
    </>
  );
}
