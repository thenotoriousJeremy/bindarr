import { useRef, useState } from 'react';
import { useAdding, useList } from './useAdding';
import { withCopies, withoutCopy } from '../../utils/numberRun';
import { failureText } from '../../utils/apiError';
import { sendJson } from '../../utils/request';
import { useT } from '../../utils/i18n';

// What a run of numbers sends, in the order typed. `added` and `taken` are its lines
// (utils/numberRun.js; the "ids" of a taken copy are the trash's), `notes` what went wrong,
// `waiting` how many numbers are still to be sent. A note stays with what it is about:
// `out` when that was to take a card out.
//
// `onCount(card, printing, by)` follows each copy, and `onChanged()` once all are sent.
export function useNumberRun({ onCount, onChanged }) {
  const { t } = useT();
  const taken = useList();
  const [notes, setNotes] = useState([]);
  const noteId = useRef(0);

  // A note: { typed, text, out } or, to be answered, { typed, cards, entry, out }.
  const note = (one) => setNotes(before => [{ id: ++noteId.current, out: false, ...one }, ...before]);
  const dismiss = (id) => setNotes(before => before.filter(n => n.id !== id));

  const { rows: added, values, waiting, send, add: put, addMore, addLess, reread } = useAdding({
    onCount, onChanged,
    onFailed: (err, { typed, out = false }, key) => note({ typed, text: failureText(t, err, key), out }),
  });

  const add = (what) => put(what, ({ data }) => {
    const { typed, box } = what;
    if (data.rule_rejected) note({ typed, text: t('run.notTaken', { place: box.name }) });
    else if (data.unplaced) note({ typed, text: t('run.noRoom', { place: box.name, count: data.unplaced }) });
  });

  // Take `quantity` copies out, in `printing` or in any finish. Which ones is the server's
  // choice: one that is not put away before one that is, then the newest.
  const take = ({ typed, card, printing, quantity }) => send({ typed, out: true }, async () => {
    for (let i = 0; i < quantity; i++) {
      try {
        const { data } = await sendJson('/api/set-completion/remove', 'POST', { card_id: card.id, printing });
        taken.change(rows => withCopies(rows, { typed, card, copy: { printing: data.printing }, ids: [data.trash_batch] }).map((row, at) => (at ? row : { ...row, asked: printing })));
        onCount(card, data.printing, -1);
      } catch (err) {
        if (err.body?.code !== 'no_copy') throw err;
        note({ typed, text: t(i > 0 ? 'run.noCopyMore' : printing ? 'run.noCopyFinish' : 'run.noCopy'), out: true });
        return;
      }
    }
  }, 'addFlow.errRemove');

  const putBack = (row) => send({ typed: row.typed, out: true }, async () => {
    const batch = taken.now.current.find(r => r.key === row.key)?.ids.at(-1);
    if (batch == null) return;
    await sendJson(`/api/collection/trash/${encodeURIComponent(batch)}/restore`, 'POST');
    taken.change(rows => withoutCopy(rows, row.key, batch));
    onCount(row.card, row.copy.printing, 1);
  }, 'undo.failed');

  return {
    added, taken: taken.list, values, notes, note, dismiss, waiting,
    add, addMore, addLess, take, takeMore: (row) => take({ typed: row.typed, card: row.card, printing: row.asked || null, quantity: 1 }), putBack, reread,
  };
}
