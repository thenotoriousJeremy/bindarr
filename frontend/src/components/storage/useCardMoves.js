import { useState } from 'react';
import { useSensor, useSensors, MouseSensor } from '@dnd-kit/core';
import { keepsPockets, pocketFor } from '../../utils/pockets';
import { undoToast, placementUndo } from '../../utils/undo';
import { apiErrorText } from '../../utils/apiError';
import { ApiError, fetchJson, sendJson } from '../../utils/request';
import { useT } from '../../utils/i18n';

// Moving single cards by hand: Arrange (tap to place), drag and drop, the
// focused card's move and delete.
export default function useCardMoves({
  selectedLoc, isBinderType, isCustom, compartments, allCards, showToast, notifyChanged,
  refreshAll, refreshCards, fetchLocations,
}) {
  const { t } = useT();
  // A refusal says why; a request that never got an answer is logged.
  const showFailure = (err, key) => {
    if (!(err instanceof ApiError)) console.error(err);
    showToast(err instanceof ApiError ? apiErrorText(t, err.body, key) : t(key));
  };
  // Manual tap-to-place ("Arrange"), custom-order containers only. Pick a card
  // (unsorted or in-container), then tap a slot to place/swap it.
  const [moveMode, setMoveMode] = useState(false);
  const [pickedEntryId, setPickedEntryId] = useState(null);

  const handleMoveCard = async (entryId, compartmentId) => {
    if (selectedLoc?.locked) {
      showToast(t('loc.lockedMove'));
      return;
    }
    const card = allCards.find(c => c.entry_id === entryId);
    const from = card?.compartment_id;
    try {
      // In a binder that keeps pockets the card takes an empty one on the other
      // page; a bare move would keep its old pocket number, taken or not.
      if (card && keepsPockets(selectedLoc)) {
        const pageCards = allCards.filter(c => c.compartment_id === compartmentId);
        await sendJson(`/api/collection/${entryId}/place`, 'POST',
          { compartment_id: compartmentId, slot: pocketFor(card, pageCards, !!selectedLoc.allow_stacking) });
      } else await sendJson(`/api/collection/${entryId}`, 'PUT', { compartment_id: compartmentId });
      showToast(t('loc.cardMoved'));
      await refreshCards({ compartments: [from, compartmentId], entries: [entryId] });
    } catch (err) { showFailure(err, 'loc.errMove'); }
  };

  // --- Manual tap-to-place (Arrange) ---
  // Pick/unpick a card to move. Tapping the picked card again cancels.
  const handlePickCard = (entryId) => {
    if (selectedLoc?.locked) {
      showToast(t('loc.lockedArrange'));
      return;
    }
    setPickedEntryId(prev => (prev === entryId ? null : entryId));
  };

  // Place a card at a slot. Binder + occupied pocket = swap; otherwise send the
  // slot and let the backend place absolutely (binder) or insert (box). The card
  // defaults to the tap-picked one; drag-and-drop passes the dragged card
  // explicitly, because its id is known before setPickedEntryId would land.
  const handlePlaceSlot = async (compartmentId, slotNumber, occupantEntryId, entryId = pickedEntryId) => {
    if (selectedLoc?.locked) {
      showToast(t('loc.lockedArrange'));
      return;
    }
    if (!entryId || occupantEntryId === entryId) { setPickedEntryId(null); return; }
    const body = { compartment_id: compartmentId };
    if (isBinderType && occupantEntryId) body.swap_with = occupantEntryId;
    else body.slot = slotNumber;
    // A swap trades the two cards' places; a placement takes the card out of
    // wherever it was. Either way only these compartments and cards change.
    const from = allCards.find(c => c.entry_id === entryId)?.compartment_id;
    try {
      const { data } = await sendJson(`/api/collection/${entryId}/place`, 'POST', body);
      const placedIn = data?.placement && compartments.find(c => c.id === data.placement.compartment_id);
      showToast(body.swap_with ? t('loc.cardsSwapped')
        : placedIn ? t('loc.cardPlacedAt', { compartment: placedIn.display_label, slot: Math.max(1, Math.round(data.placement.position / 1000)) })
          : t('loc.cardPlaced'));
      setPickedEntryId(null);
      await Promise.all([
        refreshCards({ compartments: [compartmentId, from], entries: [entryId, occupantEntryId] }),
        fetchLocations(),
      ]);
      notifyChanged();
    } catch (err) { showFailure(err, 'loc.errPlace'); }
  };

  // --- Drag-and-drop filing ---
  // Drop lands on the same handler tap-to-place uses, so the lock guard, the
  // swap rule and the backend call are shared. Only custom-order binders: the
  // /place route rejects anything else, and a box's coverflow has no stable
  // drop geometry to aim at.
  const [draggingCard, setDraggingCard] = useState(null);
  const dndEnabled = isBinderType && isCustom && !selectedLoc?.locked;
  // ponytail: mouse only. A distance-activated touch drag would swallow the
  // binder's page-swipe and the queue's scroll; touch still files by tapping
  // under Arrange. Add a delay-activated TouchSensor if that proves too slow.
  const dndSensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 8 } }));

  // Drag a filed card back out. The bulk endpoint with a null target is what the
  // Move-to-Unassigned action already uses, so unfiling has one implementation
  // and one set of rules whichever way it is triggered.
  const unfileCard = async (entryId) => {
    if (selectedLoc?.locked) {
      showToast(t('loc.lockedArrange'));
      return;
    }
    const card = allCards.find(c => c.entry_id === entryId);
    try {
      await sendJson('/api/collection/bulk', 'POST', { entry_ids: [entryId], action: 'move', value: null });
      showToast(t('loc.movedToUnsorted'), undoToast(placementUndo(card), {
        showToast, t, onDone: async () => { await refreshAll(); notifyChanged(); }
      }));
      setPickedEntryId(null);
      await Promise.all([refreshCards({ compartments: [card?.compartment_id], entries: [entryId] }), fetchLocations()]);
      notifyChanged();
    } catch (err) { showFailure(err, 'loc.errPlace'); }
  };

  const handleDragEnd = ({ active, over }) => {
    setDraggingCard(null);
    if (!over) return;
    // Dropped on the queue: the card leaves the binder rather than moving inside it.
    if (over.id === 'unsorted-queue') {
      unfileCard(active.id);
      return;
    }
    const pocket = over.data?.current;
    if (!pocket) return;
    handlePlaceSlot(pocket.compartmentId, pocket.slot, pocket.occupantEntryId, active.id);
  };

  const handleDeleteCard = async (entryId) => {
    if (selectedLoc?.locked) {
      showToast(t('loc.lockedDeleteCards'));
      return;
    }
    if (!window.confirm(t('loc.confirmRemoveCard'))) return;
    const from = allCards.find(c => c.entry_id === entryId)?.compartment_id;
    try {
      const { data } = await fetchJson(`/api/collection/${entryId}`, { method: 'DELETE' });
      showToast(t('loc.cardRemoved'), undoToast(data?.trash_batch && { kind: 'trash', batch: data.trash_batch }, {
        showToast, t, onDone: async () => { await refreshAll(); notifyChanged(); }
      }));
      await Promise.all([refreshCards({ compartments: [from], entries: [entryId] }), fetchLocations()]);
      notifyChanged();
    } catch (err) {
      console.error(err);
      showToast(t(err instanceof ApiError ? 'loc.errRemoveCard' : 'loc.errRemoveCardGeneric'));
    }
  };

  return {
  moveMode, setMoveMode, pickedEntryId, setPickedEntryId, handleMoveCard, handlePickCard,
  handlePlaceSlot, draggingCard, setDraggingCard, dndEnabled, dndSensors, handleDragEnd,
  handleDeleteCard,
  };
}
