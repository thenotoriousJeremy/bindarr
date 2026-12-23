import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import CardPanel from '../card/CardPanel';
import AddCardDialog from '../AddCardDialog';
import { stackCollectionRows } from '../../utils/stackTiles';
import { isAbortError, sendJson } from '../../utils/request';
import { useT } from '../../utils/i18n';

// A found card, opened. `what` is { entries, edit } (the ids of the copies the user has;
// `edit` starts on their fields), { rows } (the copies themselves, offline), { card, start }
// (one they have none of, and what its copy would be: see AddCardDialog), with `add` to go
// straight to adding it, or null. `onShowCopy` shows where a copy is kept.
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
        if (data.length) { setCopies({ ...stackCollectionRows(data)[0], copies: data }); return; }
        // Deleted meanwhile, on another device.
        showToast(t('apiError.entryNotFound'));
        onClose();
        onChanged();
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        console.error(err);
        showToast(t('collection.errOpenCard'), { error: true });
        onClose();
      });
    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per card opened
  }, [entries, rows]);

  if (what?.card && what.add) {
    return createPortal(
      <AddCardDialog card={what.card} start={what.start} onClose={onClose} onAdded={onChanged} onUndone={onChanged} showToast={showToast} />,
      document.body
    );
  }
  const card = what?.card || (what && copies);
  if (!card) return null;
  return createPortal(
    <CardPanel
      card={card}
      start={what.start}
      edit={!!what.edit}
      onClose={onClose}
      onChanged={onChanged}
      showToast={showToast}
      onViewStorage={onShowCopy}
      onProposeTrade={onProposeTrade}
      onViewTrade={onViewTrade}
    />,
    document.body
  );
}
