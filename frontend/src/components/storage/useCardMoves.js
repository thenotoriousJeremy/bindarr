import { useState } from 'react';
import { useSensor, useSensors, MouseSensor } from '@dnd-kit/core';
import { trashUndo, undoToast, placementUndo } from '../../utils/undo';
import { failureText } from '../../utils/apiError';
import { fetchJson, sendJson } from '../../utils/request';
import { slotText } from '../../utils/finder';
import { planIdOf } from '../../utils/plannedPockets';
import { useT } from '../../utils/i18n';

// Moving single cards by hand: Arrange (tap to place), drag and drop, the
// focused card's move and delete.
export default function useCardMoves({
  selectedLoc, isBinderType, isCustom, compartments, allCards, showToast, notifyChanged,
  refreshAll, refreshCards, fetchLocations, planned,
}) {
  const { t } = useT();
  // Manual tap-to-place ("Arrange"), custom-order containers only. Pick a card
  // (unsorted or in-container), then tap a slot to place/swap it.
  const [moveMode, setMoveMode] = useState(false);
  const [pickedEntryId, setPickedEntryId] = useState(null);

  const handleMoveCard = async (entryId, compartmentId) => {
    if (selectedLoc?.locked) {
      showToast(t('loc.isLocked'));
      return;
    }
    const from = allCards.find(c => c.entry_id === entryId)?.compartment_id;
    try {
      const { data } = await sendJson(`/api/collection/${entryId}`, 'PUT', { compartment_id: compartmentId });
      if (data?.container_full) { showToast(t('apiError.compartmentFull')); return; }
      showToast(t('loc.cardMoved'));
      await refreshCards({ compartments: [from, compartmentId], entries: [entryId] });
    } catch (err) { showToast(failureText(t, err, 'loc.errMove'), { error: true }); }
  };

  // --- Manual tap-to-place (Arrange) ---
  // Pick/unpick a card to move. Tapping the picked card again cancels.
  const handlePickCard = (entryId) => {
    if (selectedLoc?.locked) {
      showToast(t('loc.isLocked'));
      return;
    }
    setPickedEntryId(prev => (prev === entryId ? null : entryId));
  };

  // A planned card moved to another pocket; whatever is there takes its old one.
  const movePlan = async (planId, compartmentId, slotNumber) => {
    const from = planned.plans.find(p => p.id === planId)?.compartment_id;
    try {
      await sendJson(`/api/planned-pockets/${planId}/move`, 'POST', { compartment_id: compartmentId, pocket: slotNumber });
      showToast(t('loc.cardMoved'));
      setPickedEntryId(null);
      await Promise.all([refreshCards({ compartments: [compartmentId, from] }), planned.refetch()]);
    } catch (err) { showToast(failureText(t, err, 'loc.errMove'), { error: true }); }
  };

  // Place a card at a slot. Binder + occupied pocket = swap; otherwise send the
  // slot and let the backend place absolutely (binder) or insert (box). The card
  // defaults to the tap-picked one; drag-and-drop passes the dragged card
  // explicitly, because its id is known before setPickedEntryId would land.
  const handlePlaceSlot = async (compartmentId, slotNumber, occupantEntryId, entryId = pickedEntryId) => {
    if (selectedLoc?.locked) {
      showToast(t('loc.isLocked'));
      return;
    }
    if (!entryId || occupantEntryId === entryId) { setPickedEntryId(null); return; }
    if (planIdOf(entryId) != null) { await movePlan(planIdOf(entryId), compartmentId, slotNumber); return; }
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
        : [t('loc.cardMoved'), placedIn && `${placedIn.display_label}, ${slotText(t, isBinderType, Math.max(1, Math.round(data.placement.position / 1000)))}`].filter(Boolean).join(' · '));
      setPickedEntryId(null);
      await Promise.all([
        refreshCards({ compartments: [compartmentId, from], entries: [entryId, occupantEntryId] }),
        fetchLocations(),
      ]);
      notifyChanged();
    } catch (err) { showToast(failureText(t, err, 'loc.errMove'), { error: true }); }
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
      showToast(t('loc.isLocked'));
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
    } catch (err) { showToast(failureText(t, err, 'loc.errMove'), { error: true }); }
  };

  const handleDragEnd = ({ active, over }) => {
    setDraggingCard(null);
    if (!over) return;
    // Dropped on the queue: the card leaves the binder rather than moving inside it.
    if (over.id === 'unsorted-queue') {
      // A planned card isn't a copy, so there is nothing to take out.
      if (planIdOf(active.id) == null) unfileCard(active.id);
      return;
    }
    const pocket = over.data?.current;
    if (!pocket) return;
    handlePlaceSlot(pocket.compartmentId, pocket.slot, pocket.occupantEntryId, active.id);
  };

  const handleDeleteCard = async (entryId) => {
    if (selectedLoc?.locked) {
      showToast(t('loc.isLocked'));
      return;
    }
    const from = allCards.find(c => c.entry_id === entryId)?.compartment_id;
    try {
      const { data } = await fetchJson(`/api/collection/${entryId}`, { method: 'DELETE' });
      showToast(t('loc.cardRemoved'), undoToast(trashUndo(data), {
        showToast, t, onDone: async () => { await refreshAll(); notifyChanged(); }
      }));
      await Promise.all([refreshCards({ compartments: [from], entries: [entryId] }), fetchLocations()]);
      notifyChanged();
    } catch (err) {
      showToast(failureText(t, err, 'addFlow.errRemove'), { error: true });
    }
  };

  return {
  moveMode, setMoveMode, pickedEntryId, setPickedEntryId, handleMoveCard, handlePickCard,
  handlePlaceSlot, draggingCard, setDraggingCard, dndEnabled, dndSensors, handleDragEnd,
  handleDeleteCard,
  };
}
