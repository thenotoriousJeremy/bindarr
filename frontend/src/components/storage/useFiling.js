import { useState } from 'react';
import { ask } from '../../utils/ask';
import { failureText } from '../../utils/apiError';
import { fetchJson, sendJson } from '../../utils/request';
import { applyAllText } from '../../utils/storageQueries';
import { looseUndo, resortUndo, undoToast } from '../../utils/undo';
import { useBackGuard } from '../../utils/useBackGuard';
import { useT } from '../../utils/i18n';

// Putting cards away. `walk` is what PutAway.jsx goes through card by card, or null:
// { cards: [{ entry, recommended, choices }], into?, review? }, where `into` is the
// container a pile was pointed at (rather than each card at its own place), and `review`
// means the cards are placed already, by a re-sort, and only the real ones have to follow.
export default function useFiling({ selectedLoc, unsortedCards, unsortedPile, refreshAll, notifyChanged, showToast }) {
  const { t } = useT();
  const [walk, setWalk] = useState(null);
  const stop = () => { setWalk(null); refreshAll(); notifyChanged(); };
  useBackGuard(!!walk, stop);

  const failed = (err, key) => showToast(failureText(t, err, key), { error: true });
  const idsOf = (cards) => cards.map(c => c.entry_id);

  // Every loose card, each to its own place; those without an obvious one come last.
  const startPutAway = async (cards = unsortedPile) => {
    try {
      const { data } = await sendJson('/api/locations/put-away', 'POST', cards.length ? { entry_ids: idsOf(cards) } : {});
      if (!data.cards.length) { showToast(t('loc.nothingUnsorted')); return; }
      setWalk({ cards: [...data.cards.filter(c => c.recommended), ...data.cards.filter(c => !c.recommended)] });
    } catch (err) { failed(err, 'loc.errFilingMode'); }
  };

  // The ones with an obvious place, all at once.
  const putAllAway = async (cards, count) => {
    if (!await ask({ title: t('putAway.allTitle', { count }), text: t('putAway.allText'), yes: t('cards.putAway'), safe: true })) return false;
    try {
      const { data } = await sendJson('/api/locations/put-away/all', 'POST', { entry_ids: idsOf(cards) });
      showToast(applyAllText(t, data), undoToast(looseUndo(data.entry_ids), { showToast, t, onDone: async () => { await refreshAll(); notifyChanged(); } }));
      stop();
      return true;
    } catch (err) { failed(err, 'loc.errFileBatch'); return false; }
  };

  // The pile into the open container: shown one by one, or all at once.
  const startFilingMode = async () => {
    if (!unsortedCards.length || !selectedLoc) return;
    try {
      const { data } = await sendJson(`/api/locations/${selectedLoc.id}/recommend-batch`, 'POST', { entry_ids: idsOf(unsortedCards) });
      const cards = data.filter(d => d.recommended).map(d => ({ ...d, choices: [] }));
      const left = data.length - cards.length;
      if (!cards.length) { showToast(t('loc.filingNoFit', { name: selectedLoc.name, count: left })); return; }
      setWalk({ cards, into: selectedLoc.id });
      if (left > 0) showToast(t('loc.filingStarted', { count: cards.length, name: selectedLoc.name, left }));
    } catch (err) { failed(err, 'loc.errFilingMode'); }
  };

  const handleApplyAll = async () => {
    if (!selectedLoc || !unsortedCards.length) return;
    try {
      const { data } = await sendJson(`/api/locations/${selectedLoc.id}/apply-all`, 'POST', { entry_ids: idsOf(unsortedCards) });
      showToast(applyAllText(t, data));
      await refreshAll();
      notifyChanged();
    } catch (err) { failed(err, 'loc.errFileBatch'); }
  };

  const startResort = async () => {
    if (!selectedLoc) return;
    try {
      const { data } = await fetchJson(`/api/locations/${selectedLoc.id}/resort`, { method: 'POST' });
      await refreshAll();
      if (!Array.isArray(data) || data.length === 0) { showToast(t('loc.nothingToResort')); return; }
      // Only what lies somewhere else now has to be moved in the real one.
      const moved = data.filter(({ was, recommended }) => !was || !recommended
        || was.compartment_id !== recommended.compartment_id || was.position !== recommended.position);
      if (moved.length === 0) { showToast(t('loc.alreadyInOrder')); return; }
      const walk = moved.filter(c => c.recommended).map(c => ({ ...c, choices: [] }));
      if (walk.length) setWalk({ cards: walk, into: selectedLoc.id, review: true });
      const out = data.filter(c => !c.recommended).length;
      showToast([walk.length && t('loc.resorted'), out && t('loc.resortedOut', { count: out })].filter(Boolean).join(' '), undoToast(resortUndo(selectedLoc.id, data), {
        showToast, t, onDone: async () => { setWalk(null); await refreshAll(); notifyChanged(); }
      }));
    } catch (err) { failed(err, 'loc.errResort'); }
  };

  return { walk, stopWalk: stop, startPutAway, putAllAway, startFilingMode, handleApplyAll, startResort };
}
