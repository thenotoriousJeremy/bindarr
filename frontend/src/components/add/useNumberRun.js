import { useRef, useState } from 'react';
import { useCopyValues } from './useCopyValues';
import { withChanged, withCopies, withMore, withoutCopy } from '../../utils/numberRun';
import { defaultFinish } from '../../utils/setCompletion';
import { fetchPrinting } from '../../utils/fetchPrinting';
import { failureText } from '../../utils/apiError';
import { sendJson } from '../../utils/request';
import { useT } from '../../utils/i18n';

// A list a request can read as it is by the time it runs, not as it was when drawn.
function useList() {
  const [list, setList] = useState([]);
  const now = useRef(list);
  const change = (fn) => { now.current = fn(now.current); setList(now.current); };
  return { list, now, change };
}

// What a run of numbers sends, one request at a time in the order typed: in a box or a
// binder that is the order the cards end up in. `added` and `taken` are its lines
// (utils/numberRun.js; the "ids" of a taken copy are the trash's), `notes` what went wrong,
// `waiting` how many numbers are still to be sent. A note stays with what it is about:
// `out` when that was to take a card out.
//
// `onCount(card, printing, by)` follows each copy, and `onChanged()` once all are sent.
export function useNumberRun({ onCount, onChanged }) {
  const { t } = useT();
  const added = useList();
  const taken = useList();
  const [notes, setNotes] = useState([]);
  const [waiting, setWaiting] = useState(0);
  const [values, learn] = useCopyValues();
  const line = useRef(Promise.resolve());
  const left = useRef(0);
  const noteId = useRef(0);

  // A note: { typed, text, out } or, to be answered, { typed, cards, entry, out }.
  const note = (one) => setNotes(before => [{ id: ++noteId.current, out: false, ...one }, ...before]);
  const dismiss = (id) => setNotes(before => before.filter(n => n.id !== id));

  const send = (typed, job, errorKey, out = false) => {
    left.current += 1;
    setWaiting(left.current);
    line.current = line.current.then(async () => {
      try {
        await job();
      } catch (err) {
        note({ typed, text: failureText(t, err, errorKey), out });
      }
      left.current -= 1;
      setWaiting(left.current);
      if (left.current === 0) onChanged();
    });
  };

  const post = async (card, copy, quantity, box) => {
    const { data } = await sendJson('/api/collection', 'POST', { ...copy, card_id: card.id, game: card.game, quantity, location_id: box ? box.id : null });
    const ids = data.ids?.length ? data.ids : [data.id];
    learn(ids);
    onCount(card, copy.printing, ids.length);
    return { ids, data };
  };

  // Put `quantity` copies in, into `box` ({ id, name }) if there is one. Without a finish
  // they are in the card's usual one, which takes the card itself to know where the set's
  // list has no more than its name.
  const add = ({ typed, card, copy: asked, quantity, box }) => send(typed, async () => {
    const whole = !asked.printing && card.incomplete && !card.variants?.length ? await fetchPrinting(card, card.language || 'English').catch(() => card) : card;
    const copy = { ...asked, printing: asked.printing || defaultFinish(whole, card.game) };
    const { ids, data } = await post(card, copy, quantity, box);
    added.change(rows => withCopies(rows, { typed, card, copy, ids }).map((row, i) => (i ? row : { ...row, box, place: data.placement?.label })));
    if (data.rule_rejected) note({ typed, text: t('run.notTaken', { place: box.name }) });
    else if (data.unplaced) note({ typed, text: t('run.noRoom', { place: box.name, count: data.unplaced }) });
  }, 'search.errAddCard');

  const addMore = (row) => send(row.typed, async () => {
    const { ids } = await post(row.card, row.copy, 1, row.box);
    added.change(rows => withMore(rows, row.key, ids));
  }, 'search.errAddCard');

  // A copy that was in for a moment only is no loss, so it skips the trash.
  const addLess = (row) => send(row.typed, async () => {
    const id = added.now.current.find(r => r.key === row.key)?.ids.at(-1);
    if (id == null) return;
    let gone = false; // already, by another way
    await sendJson(`/api/collection/${id}?trash=0`, 'DELETE').catch(err => { if (err.status !== 404) throw err; gone = true; });
    added.change(rows => withoutCopy(rows, row.key, id));
    if (!gone) onCount(row.card, row.copy.printing, -1);
  }, 'addFlow.errRemove');

  // Take `quantity` copies out, in `printing` or in any finish. Which ones is the server's
  // choice: one that is not put away before one that is, then the newest.
  const take = ({ typed, card, printing, quantity }) => send(typed, async () => {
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
  }, 'addFlow.errRemove', true);

  const putBack = (row) => send(row.typed, async () => {
    const batch = taken.now.current.find(r => r.key === row.key)?.ids.at(-1);
    if (batch == null) return;
    await sendJson(`/api/collection/trash/${encodeURIComponent(batch)}/restore`, 'POST');
    taken.change(rows => withoutCopy(rows, row.key, batch));
    onCount(row.card, row.copy.printing, 1);
  }, 'undo.failed', true);

  // A line's copies were opened, and may have been changed or deleted there.
  const reread = async (row) => {
    try {
      const { data } = await sendJson('/api/collection/lookup', 'POST', { entry_ids: row.ids });
      added.change(rows => withChanged(rows, row.key, data));
      if (data.length < row.ids.length) onCount(row.card, row.copy.printing, data.length - row.ids.length);
      learn(data.map(c => c.entry_id));
    } catch { /* the line stays as it was */ }
  };

  return {
    added: added.list, taken: taken.list, values, notes, note, dismiss, waiting,
    add, addMore, addLess, take, takeMore: (row) => take({ typed: row.typed, card: row.card, printing: row.asked || null, quantity: 1 }), putBack, reread,
  };
}
