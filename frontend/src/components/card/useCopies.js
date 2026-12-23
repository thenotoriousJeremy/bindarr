import { useEffect, useRef, useState } from 'react';
import { apiErrorText } from '../../utils/apiError';
import { isOffline } from '../../utils/offline';
import { sameCard } from '../../utils/copyForm';
import { LatestRequest, isAbortError, sendJson } from '../../utils/request';
import { useStableCallback } from '../../utils/useStableCallback';
import { addedUndo, historyUndo, undoToast } from '../../utils/undo';
import { useT } from '../../utils/i18n';

const memberIdsOf = (card) => (card.member_ids?.length ? card.member_ids : [card.entry_id].filter(Boolean));

// The copies the card panel stands for, and what can be done with them. `card` is a row of
// the collection, a stack of them (`member_ids`), or a card nobody has a copy of. `rows` are
// the copies in full (`card.copies`, if they were read already): null while they are read, [] when they could not be. Whatever is
// done, the panel goes on with the copies that are left, and closes with the last one.
export function useCopies(card, { onChanged, onClose, showToast }) {
  const { t } = useT();
  const [ids, setIds] = useState(() => memberIdsOf(card));
  const [rows, setRows] = useState(() => card.copies || null);
  const [busy, setBusy] = useState(false);
  const cardId = useRef(card.card_id);
  // An Undo can be pressed after the panel was closed.
  const open = useRef(true);
  const asked = useRef(null);
  if (!asked.current) asked.current = new LatestRequest();

  const read = async (wanted) => {
    if (!wanted.length) { setRows(null); return; }
    // What the page behind knows of them, which is all there is without a connection.
    if (isOffline()) { setRows(card.copies || [card]); return; }
    const req = asked.current.begin();
    try {
      const { data } = await sendJson('/api/collection/lookup', 'POST', { entry_ids: wanted }, { signal: req.signal });
      if (!req.isLatest()) return;
      if (!data.length) {
        // Deleted meanwhile, on another device.
        showToast(t('apiError.entryNotFound'));
        onChanged();
        onClose();
        return;
      }
      const stayed = sameCard(data, cardId.current);
      cardId.current = stayed[0].card_id;
      setRows(stayed);
      setIds(stayed.map(row => row.entry_id));
    } catch (err) {
      if (isAbortError(err) || !req.isLatest()) return;
      console.error(err);
      setRows(now => now || []);
    }
  };
  useEffect(() => {
    open.current = true;
    if (!card.copies) read(ids);
    return () => { open.current = false; asked.current.cancel(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per card: the panel draws each anew
  }, []);

  // Says what was done, with Undo, and has everything read again.
  const done = (message, undo, left = ids) => {
    if (message) {
      showToast(message, undoToast(undo, { showToast, t, onDone: () => done(null, null, ids) }));
    }
    onChanged();
    if (!open.current) return;
    if (!left.length) { onClose(); return; }
    setIds(left);
    read(left);
  };
  const attempt = async (work, failure) => {
    setBusy(true);
    try {
      await work();
      return true;
    } catch (err) {
      console.error(err);
      showToast(err.body ? apiErrorText(t, err.body, failure) : t('common.errBackend'), { error: true });
      return false;
    } finally {
      setBusy(false);
    }
  };

  // Changes `count` of the copies `of`, or all of them. `quiet` where the change shows by
  // itself. Whether it went through.
  const edit = useStableCallback((of, changes, { count = null, quiet = false } = {}) => attempt(async () => {
    const { data } = await sendJson('/api/collection/edit', 'POST', { entry_ids: of, ...(count ? { count } : {}), changes });
    const notes = [
      ...Object.entries(data.skipped || {}).map(([reason, n]) => t(`bulkEdit.skipped.${reason}`, { count: n })),
      ...(data.container_full ? [t('panel.noRoom')] : []),
    ];
    done(quiet && !notes.length ? null : [t('bulkEdit.done', { count: data.affected || 0 }), ...notes].join(' '), historyUndo(data));
  }, 'inspector.errUpdate'));

  // Into the trash.
  const remove = useStableCallback((gone) => attempt(async () => {
    const { data } = gone.length > 1
      ? await sendJson('/api/collection/bulk', 'POST', { entry_ids: gone, action: 'delete' })
      : await sendJson(`/api/collection/${gone[0]}`, 'DELETE');
    done(t('panel.trashed', { count: gone.length, name: card.name }), data?.trash_batch && { kind: 'trash', batch: data.trash_batch }, ids.filter(id => !gone.includes(id)));
  }, 'collection.errDelete'));

  // One more like the copies of `group`.
  const addLike = useStableCallback((group) => attempt(async () => {
    const { data } = await sendJson(`/api/collection/${group.ids[0]}`, 'PUT', { quantity: group.count + 1, stack_entry_ids: group.ids });
    const made = (data.stack_entry_ids || []).filter(id => !ids.includes(id));
    done(t(data.unplaced_copies ? 'stack.addedOneUnsorted' : 'stack.addedOne'), historyUndo({ history_batch: data.added_batch }) || addedUndo(made), [...ids, ...made]);
  }, 'inspector.errUpdate'));

  // Copies that came or went by another dialog, which said so itself.
  const settle = useStableCallback((left) => done(null, null, left));
  const reread = useStableCallback(() => { onChanged(); read(ids); });

  const showAll = useStableCallback((all) => { setIds(all); read(all); });

  return { ids, rows, busy, showAll, edit, remove, addLike, settle, reread };
}
