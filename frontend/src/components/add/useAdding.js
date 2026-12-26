import { useRef, useState } from 'react';
import { useCopyValues } from './useCopyValues';
import { withChanged, withCopies, withMore, withoutCopy } from '../../utils/numberRun';
import { fetchPrinting } from '../../utils/fetchPrinting';
import { sendJson } from '../../utils/request';
import { usualFinish } from '../../utils/addFlow';

const nothing = () => {};

// A list a request can read as it is by the time it runs, not as it was when drawn.
export function useList() {
  const [list, setList] = useState([]);
  const now = useRef(list);
  const change = (fn) => { now.current = fn(now.current); setList(now.current); };
  return { list, now, change };
}

// What a page puts in the collection, as the lines of its list (utils/numberRun.js): one
// request at a time in the order asked, for in a box or a binder that is the order the
// cards end up in. `values` is what the copies are worth and where they are, `waiting` how
// many requests are still to be sent.
//
// `onCount(card, printing, by)` follows each copy, `onChanged()` comes once all are sent,
// and `onFailed(err, about, key)` for one that failed: `about` is what it was for, `key`
// the text for an answer that does not say why.
export function useAdding({ onCount = nothing, onChanged, onFailed }) {
  const { list: rows, now, change } = useList();
  const [waiting, setWaiting] = useState(0);
  const [values, learn] = useCopyValues();
  const line = useRef(Promise.resolve());
  const left = useRef(0);

  // Any request that has to wait for the ones before it.
  const send = (about, job, key) => {
    left.current += 1;
    setWaiting(left.current);
    line.current = line.current.then(async () => {
      try {
        await job();
      } catch (err) {
        onFailed(err, about, key);
      }
      left.current -= 1;
      setWaiting(left.current);
      if (left.current === 0) onChanged();
    });
  };

  const post = async (card, copy, quantity, box) => {
    const { data } = await sendJson('/api/collection', 'POST', { ...copy, card_id: card.id, game: card.game, quantity, location_id: box ? box.id : null });
    return { copy, ids: data.ids?.length ? data.ids : [data.id], data };
  };
  // A binder that sorts itself moves its cards along for a new one, so where the others in
  // it are is asked again.
  const learnIn = (box, ids = []) => learn([...(box ? now.current.filter(row => row.box?.id === box.id).flatMap(row => row.ids) : []), ...ids]);
  const count = (card, box, { copy, ids }) => { learnIn(box, ids); onCount(card, copy.printing, ids.length); };
  const list = ({ typed, card, box }, { copy, ids }) => {
    count(card, box, { copy, ids });
    change(all => withCopies(all, { typed, card, copy, ids }).map((row, i) => (i ? row : { ...row, box })));
  };

  // Put `quantity` copies in, into `box` ({ id, name }) if there is one. Without a finish
  // they are in the card's usual one, which takes the card itself to know where a list or
  // a scan has no more than its name. `done` is told { copy, ids, data } of the answer.
  const add = (what, done = nothing) => send(what, async () => {
    const { card, copy: asked, quantity = 1, box } = what;
    const whole = !asked.printing && card.incomplete && !card.variants?.length ? await fetchPrinting(card, card.language || 'English').catch(() => card) : card;
    const answer = await post(card, { ...asked, printing: asked.printing || usualFinish(whole, card.game) }, quantity, box);
    list(what, answer);
    done(answer);
  }, 'apiError.addFailed');

  // Copies the add form put in: `answers` are { copy, ids, data } of each of its requests.
  const took = (what, answers) => { answers.forEach(answer => list(what, answer)); onChanged(); };

  const addMore = (row) => send(row, async () => {
    const answer = await post(row.card, row.copy, 1, row.box);
    count(row.card, row.box, answer);
    change(all => withMore(all, row.key, answer.ids));
  }, 'apiError.addFailed');

  // Take these copies out again. One that was in for a moment only is no loss, so it skips
  // the trash.
  const drop = async (row, ids) => {
    for (const id of ids) {
      let gone = false; // already, by another way
      await sendJson(`/api/collection/${id}?trash=0`, 'DELETE').catch(err => { if (err.status !== 404) throw err; gone = true; });
      change(all => withoutCopy(all, row.key, id));
      if (!gone) onCount(row.card, row.copy.printing, -1);
    }
    if (row.box) learnIn(row.box);
  };
  const addLess = (row) => send(row, async () => {
    const id = now.current.find(r => r.key === row.key)?.ids.at(-1);
    if (id != null) await drop(row, [id]);
  }, 'addFlow.errRemove');

  // Copies that were taken out by another way: the add form's Undo.
  const lost = (ids) => {
    const gone = new Set(ids);
    const from = now.current.find(row => row.box && row.ids.some(id => gone.has(id)))?.box;
    change(all => all.map(row => ({ ...row, ids: row.ids.filter(id => !gone.has(id)) })).filter(row => row.ids.length));
    if (from) learnIn(from);
    onChanged();
  };

  // A line's copies were opened, and may have been changed or deleted there.
  const reread = async (row) => {
    try {
      const { data } = await sendJson('/api/collection/lookup', 'POST', { entry_ids: row.ids });
      change(all => withChanged(all, row.key, data));
      if (data.length < row.ids.length) onCount(row.card, row.copy.printing, data.length - row.ids.length);
      learn(data.map(c => c.entry_id));
    } catch { /* the line stays as it was */ }
  };

  return { rows, now, change, values, learn, waiting, send, add, took, addMore, addLess, drop, lost, reread };
}
