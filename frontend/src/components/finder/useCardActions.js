import { useRef, useState } from 'react';
import { copyToAdd, ownRow } from '../../utils/finder';
import { printingShort, conditionLabel, hasFinishes } from '../../utils/cardOptions';
import { displayName } from '../../utils/languages';
import { addedUndo, runUndo, undoResult } from '../../utils/undo';
import { apiErrorText } from '../../utils/apiError';
import { fetchPrinting } from '../../utils/fetchPrinting';
import { sendJson } from '../../utils/request';
import { useT } from '../../utils/i18n';

const PENDING = Infinity;

// A slab is one thing with a number of its own: it is opened, never counted up or down.
export const isSlab = (row) => row.kind === 'own' && !!row.stack.grader;

// + and − on the rows of a search (utils/finder.js ownRow, cardRow). A count changes as
// it is pressed; the requests go out one at a time per row, in the order pressed, and
// once a row's are done the search is asked again (`onChanged`, which returns the stamp
// that answer will have). Until then `countOf` adds the presses to the count the answer
// has. `answered` is the stamp of the answer on screen.
//
// `game` and `chips` are those of a row that does not say what it is `of`.
//
// `say({ text, undo, added })` tells what happened: `undo` takes it back, `added` holds
// the entry ids of a copy just made, to change it.
export function useCardActions({ game, chips, answered, onChanged, say }) {
  const { t } = useT();
  const [, redraw] = useState(0);
  const rows = useRef(new Map());
  const contextOf = (row) => row.of || { game, chips };

  const active = (id) => { const one = rows.current.get(id); return one && one.until > answered ? one : null; };
  const baseOf = (row) => (row.kind === 'own' ? row.stack.qty : row.have);
  const countOf = (row) => baseOf(row) + (active(row.id)?.pressed || 0);

  const changed = () => { const stamp = onChanged(); redraw(n => n + 1); return stamp; };
  const takeBack = (undo) => undo && (async () => {
    const result = await runUndo(undo);
    const { key, values } = undoResult(undo, result);
    say({ text: t(key, values) });
    if (result.ok) changed();
  });

  // One press. `job(state)` sends it and returns what to say; `state` carries the
  // stack's own ids and count from one press to the next.
  const press = (row, by, job) => {
    let one = active(row.id);
    if (!one) {
      one = { pressed: 0, waiting: 0, line: Promise.resolve(), ids: row.kind === 'own' ? row.stack.entries : [], qty: baseOf(row) };
      rows.current.set(row.id, one);
    }
    one.pressed += by;
    one.waiting += 1;
    one.until = PENDING;
    redraw(n => n + 1);
    one.line = one.line.then(async () => {
      try {
        const said = await job(one);
        one.qty += by;
        say(said);
      } catch (err) {
        console.error(err);
        one.pressed -= by;
        say({ text: err.body?.code === 'no_copy' ? t('addFlow.noCopyToRemove') : apiErrorText(t, err.body, by > 0 ? 'apiError.addFailed' : 'addFlow.errRemove') });
      }
      if (--one.waiting === 0) one.until = changed();
    });
  };

  const add = (row) => {
    const { card } = row;
    const name = displayName(card);
    const count = countOf(row) + 1;
    const { game: its, chips: typed } = contextOf(row);
    if (row.kind === 'own') {
      // One more like these: the stack's newest copy says what it is.
      press(row, 1, async (one) => {
        const before = one.ids;
        const { data } = await sendJson(`/api/collection/${before[0]}`, 'PUT', { quantity: one.qty + 1, stack_entry_ids: before });
        one.ids = data.stack_entry_ids || before;
        const added = one.ids.filter(id => !before.includes(id));
        return { text: t('finder.said.addedMore', { name, count }), undo: takeBack(addedUndo(added)), added };
      });
      return row.id;
    }
    press(row, 1, async () => {
      // The prices say which finish a card comes in. One known only from its game's
      // list has none yet, so it is looked up first.
      const whole = card.incomplete ? await fetchPrinting({ ...card, game: its }, card.language || 'English').catch(() => card) : card;
      const copy = copyToAdd(whole, typed, its);
      const { data } = await sendJson('/api/collection', 'POST', { ...copy, card_id: card.id, game: its, quantity: 1, location_id: null });
      const added = data.ids?.length ? data.ids : [data.id];
      const text = count > 1 ? t('finder.said.addedMore', { name, count })
        : !hasFinishes(its) ? t('sets.addedOne', { name })
          : t('finder.said.added', { name, condition: conditionLabel(t, copy.condition), finish: printingShort(t, copy.printing, its) });
      return { text, undo: takeBack(addedUndo(added)), added };
    });
    // Where the card is found from now on: among the user's own.
    const copy = copyToAdd(card, typed, its);
    return ownRow({ card, finish: copy.printing, condition: copy.condition, language: copy.language }).id;
  };

  const remove = (row) => {
    const { card } = row;
    const name = displayName(card);
    const count = countOf(row) - 1;
    if (count < 0) return;
    press(row, -1, async (one) => {
      let data;
      if (row.kind !== 'own') {
        // Which copy goes is the server's choice: one in no box first, then the newest.
        ({ data } = await sendJson('/api/set-completion/remove', 'POST', { card_id: card.id }));
      } else if (one.qty > 1) {
        ({ data } = await sendJson(`/api/collection/${one.ids[0]}`, 'PUT', { quantity: one.qty - 1, stack_entry_ids: one.ids }));
        one.ids = data.stack_entry_ids || one.ids;
      } else {
        ({ data } = await sendJson(`/api/collection/${one.ids[0]}`, 'DELETE'));
      }
      return {
        text: count > 0 ? t('finder.said.removed', { name, count }) : t('toast.deleted', { name }),
        undo: takeBack(data.trash_batch && { kind: 'trash', batch: data.trash_batch }),
      };
    });
  };

  return { countOf, add, remove };
}
