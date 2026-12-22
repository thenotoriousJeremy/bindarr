import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import CardInspectorModal from '../CardInspectorModal';
import AddCardDialog from '../AddCardDialog';
import { stackCollectionRows } from '../../utils/stackTiles';
import { isAbortError, sendJson } from '../../utils/request';
import { useT } from '../../utils/i18n';

// A found card, opened: the pop-up for copies the user has, the add form for a card
// they have none of. `what` is { entries, edit } (the copies' ids; `edit` starts on
// their fields), { rows } (the copies themselves, offline), { card, start } (see
// AddCardDialog) or null. `onShowCopy` shows where a copy is kept.
export default function OpenedCard({ what, onClose, onChanged, showToast, onShowCopy, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  const [copies, setCopies] = useState(null);
  const { entries, rows } = what || {};

  useEffect(() => {
    if (rows) { setCopies({ ...stackCollectionRows(rows)[0], copies: rows }); return undefined; }
    if (!entries) { setCopies(null); return undefined; }
    const controller = new AbortController();
    sendJson('/api/collection/lookup', 'POST', { entry_ids: entries }, { signal: controller.signal })
      .then(({ data }) => {
        if (data.length) { setCopies(stackCollectionRows(data)[0]); return; }
        // Deleted meanwhile, on another device.
        showToast(t('apiError.entryNotFound'));
        onClose();
        onChanged();
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        console.error(err);
        showToast(t('collection.errOpenCard'));
        onClose();
      });
    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per card opened
  }, [entries, rows]);

  if (what?.card) {
    return createPortal(
      <AddCardDialog card={what.card} start={what.start} onClose={onClose} onAdded={onChanged} onUndone={onChanged} showToast={showToast} />,
      document.body
    );
  }
  if (!copies) return null;
  return createPortal(
    <CardInspectorModal
      card={copies}
      startInEdit={!!what?.edit}
      onClose={onClose}
      onUpdate={onChanged}
      showToast={showToast}
      onViewStorage={onShowCopy}
      onProposeTrade={onProposeTrade}
      onViewTrade={onViewTrade}
    />,
    document.body
  );
}
