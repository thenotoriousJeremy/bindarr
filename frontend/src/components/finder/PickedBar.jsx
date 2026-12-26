import { useState } from 'react';
import { CopyPlus } from 'lucide-react';
import SelectionBar, { SelectHead } from '../SelectionBar';
import { useListAction } from '../useListAction';
import { apiErrorText } from '../../utils/apiError';
import { fetchPrinting } from '../../utils/fetchPrinting';
import { copyToAdd } from '../../utils/finder';
import { sendJson } from '../../utils/request';
import { pickedBatches } from '../../utils/pickedCards';
import { addedUndo, undoToast } from '../../utils/undo';
import { useT } from '../../utils/i18n';

const AT_ONCE = 4;

// What to do with the cards picked on the results page: one of each into the collection,
// or onto the wishlist or a list. `picked` is a Map of card id -> card.
export default function PickedBar({ picked, total, game, chips, onAll, onClear, onDone, onChanged, showToast }) {
  const { t } = useT();
  const [adding, setAdding] = useState(null);
  const list = useListAction({ game, ids: [...picked.keys()], showToast });

  const add = async () => {
    const cards = [...picked.values()];
    const all = cards.length;
    setAdding({ done: 0, total: all });
    // One known only from its game's list doesn't say yet which finish it comes in.
    const copies = [];
    const waiting = [...cards];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      while (waiting.length) {
        const card = waiting.shift();
        const whole = card.incomplete ? await fetchPrinting({ ...card, game }, card.language || 'English').catch(() => card) : card;
        copies.push({ ...copyToAdd(whole, chips, game), card_id: card.id });
      }
    }));
    const made = [];
    let failed = 0;
    let done = 0;
    let why = null;
    for (const batch of pickedBatches(copies)) {
      try {
        const { data } = await sendJson('/api/collection/bulk-add', 'POST', { ...batch, quantity: 1, game });
        made.push(...data.ids);
        failed += data.failed.length;
        why = why || data.failed[0]?.error;
      } catch (err) {
        failed += batch.card_ids.length;
        why = why || apiErrorText(t, err.body, 'search.errAddCards');
      }
      done += batch.card_ids.length;
      setAdding({ done, total: all });
    }
    setAdding(null);
    showToast(
      failed ? t('addFlow.addedSomeFailed', { count: made.length, failed, error: why || t('search.errAddCards') }) : t('addFlow.addedCopies', { count: made.length }),
      made.length ? undoToast(addedUndo(made), { showToast, t, onDone: onChanged }) : undefined,
    );
    if (made.length) { onChanged(); onDone(); }
  };

  return (
    <>
      <SelectHead small count={picked.size} total={total} onAll={onAll} onDone={onDone} />
      {picked.size > 0 && (
        <SelectionBar about={t('cards.nCards', { count: picked.size })} onClear={onClear} actions={[
          { key: 'add', label: adding ? t('addFlow.addingProgress', adding) : t('find.addPicked'), Icon: CopyPlus, main: true, solid: true, disabled: !!adding, onSelect: add },
          { ...list.action, disabled: !!adding },
        ]} />
      )}
      {list.dialog}
    </>
  );
}
