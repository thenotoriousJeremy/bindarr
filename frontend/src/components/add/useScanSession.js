import { useEffect, useRef, useState } from 'react';
import { useAdding } from './useAdding';
import { copyOf } from '../scanner/scanMatch';
import { START, answered, failedAdd, lookedUp, sureScan, swapped, unsureScan } from '../../utils/scanSession';
import { rowKey } from '../../utils/numberRun';
import { failureText } from '../../utils/apiError';
import { bulkResultText } from '../../utils/bulkResult';
import { undoFor, undoToast } from '../../utils/undo';
import { celebrateScan } from '../../utils/celebrate';
import { displayName } from '../../utils/languages';
import { sendJson } from '../../utils/request';
import { useStableCallback } from '../../utils/useStableCallback';
import { setOpeningUnit, unlinkedCopies, useOpeningUnit } from '../../utils/openingUnit';
import { useT } from '../../utils/i18n';

// What the scanner has put in since it was last finished with (`rows`, from useAdding.js),
// what of it still needs a look (`questions`, utils/scanSession.js), the one of `boxes` the
// cards go to, and the note over the camera about the last scan:
//   { kind: 'adding', card }
//   { kind: 'added', card, copy, ids, trouble, others }   `others` are what else it could be
//   { kind: 'ask', id }                                   the question with this id
//   { kind: 'bad', text }                                 nothing came of it
// `active` is false while another page is shown: what was scanned is still being sent then.
// `onChanged()` comes once all of it is.
export function useScanSession({ active, boxes, onChanged, showToast }) {
  const { t } = useT();
  const [state, setState] = useState(START);
  const now = useRef(state);
  const change = (next) => { now.current = next; setState(next); };
  const [note, setNote] = useState(null);
  const turn = useRef(0); // an answer that is late does not take the place of a newer note
  const say = (next) => { turn.current += 1; setNote(next); return turn.current; };
  // A box of another game, or one that is gone by now, takes no card.
  const [boxId, setBoxId] = useState(null);
  const box = boxes.find(l => l.id === boxId) || null;

  const onFailed = useStableCallback((err, what, key) => {
    const text = failureText(t, err, key);
    if (!what.scanned || !active) showToast(what.card ? `${displayName(what.card)}: ${text}` : text);
    if (!what.scanned) return;
    change(failedAdd(now.current, { card: what.card, copy: what.copy, text, times: what.quantity }));
    say({ kind: 'ask', id: now.current.questions[0].id });
  });
  const adding = useAdding({ onChanged, onFailed });

  // Scanning out of an opened box or pack (the Sealed pages, utils/openingUnit.js): what
  // goes in from then on is recorded as out of it, which shares its price over them.
  const unit = useOpeningUnit();
  const from = useRef({ id: null, seen: new Set(), before: new Set() });
  if (from.current.id !== (unit?.id ?? null)) {
    const ids = adding.now.current.flatMap(row => row.ids);
    from.current = { id: unit?.id ?? null, seen: new Set(ids), before: new Set(ids) };
  }
  const unlinked = () => unlinkedCopies(adding.now.current, unit, from.current.seen);
  const link = async (ids = unlinked()) => {
    if (!ids.length) return;
    ids.forEach(id => from.current.seen.add(id));
    await sendJson('/api/collection/bulk', 'POST', { entry_ids: ids, action: 'set_sealed_unit', value: unit.id });
  };
  // Going elsewhere is being done with the box: what is scanned later is not out of it.
  const left = useRef({ active, unit: null });
  useEffect(() => {
    if (left.current.active && !active) left.current.unit = unit;
    left.current.active = active;
    if (adding.waiting) return;
    if (unlinked().length) adding.send({}, link, 'sealed.errLink');
    if (left.current.unit && left.current.unit === unit) setOpeningUnit(null);
  }, [active, unit, adding.rows, adding.waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  // What is to be said about where a copy went, if the box did not take it.
  const troubleOf = (data, into) => (into && data.rule_rejected ? t('run.notTaken', { place: into.name })
    : into && data.unplaced ? t('run.noRoom', { place: into.name, count: data.unplaced }) : null);

  const put = (card, copy, quantity = 1, others = null) => {
    const mine = say({ kind: 'adding', card });
    const into = box && { id: box.id, name: box.name };
    adding.add({ scanned: true, card, copy, quantity, box: into }, ({ copy: went, ids, data }) => {
      celebrateScan(card);
      if (mine === turn.current) setNote({ kind: 'added', card, copy: went, ids, trouble: troubleOf(data, into), others });
    });
  };

  // The scan was sure of its card. `others` is { rest, photo, game, lang }, for "Not this one?".
  const found = (card, others) => {
    const copy = copyOf(card, others.lang);
    const [next, asked] = sureScan(now.current, card, copy);
    change(next);
    if (asked) say({ kind: 'ask', id: asked });
    else put(card, copy, 1, others);
  };
  // It was not: { cards, rest, photo, game, lang, alike, unknown }.
  const unsure = (question) => {
    const [next, asked] = unsureScan(now.current, question);
    change(next);
    say({ kind: 'ask', id: asked });
  };
  const failed = (text) => { say({ kind: 'bad', text }); };
  const hush = () => { say(null); };

  // Answers, all of them from the picker or the question itself. A card that was looked up:
  const typed = (card, lang) => { change(lookedUp(now.current, card)); put(card, copyOf(card, lang)); };
  // ... the question with this id, with null for "none of them" or "no more of it":
  const answer = (id, card) => {
    const question = now.current.questions.find(q => q.id === id);
    if (!question) return;
    const copy = card && (question.kind === 'which' ? copyOf(card, question.lang) : question.copy);
    change(answered(now.current, id, card, copy)[0]);
    if (card) put(card, copy, question.kind === 'which' ? 1 : question.times);
  };
  // ... "Not this one?": the copies that note is about go again, and `card` in their place.
  const instead = ({ card: wrong, copy, ids, others }, card) => {
    adding.send({ card: wrong }, () => adding.drop(
      adding.now.current.find(row => row.ids.includes(ids[0])) || { key: rowKey(wrong, copy), card: wrong, copy }, ids,
    ), 'addFlow.errRemove');
    change(swapped(now.current, wrong, card));
    put(card, copyOf(card, others.lang));
  };

  // A card that went in through the add form (AddCardDialog), which says so itself, and one
  // it took back.
  const took = ({ card, lines }) => { hush(); adding.took({ card, box: box && { id: box.id, name: box.name } }, lines); };
  const untook = ({ lines }) => adding.lost(lines.flatMap(line => line.ids));

  // The cards already in the list go along, in the order they were scanned.
  const chooseBox = (next) => {
    setBoxId(next ? next.id : null);
    if (!adding.now.current.length && !adding.waiting) return;
    const value = next ? next.id : null;
    adding.send({}, async () => {
      const ids = adding.now.current.flatMap(row => row.ids).sort((a, b) => a - b);
      if (!ids.length) return;
      const { data } = await sendJson('/api/collection/bulk', 'POST', { entry_ids: ids, action: 'move', value });
      adding.change(rows => rows.map(row => ({ ...row, box: next && { id: next.id, name: next.name } })));
      adding.learn(ids);
      const back = undoToast(undoFor('move', value, data), { showToast, t, onDone: () => { adding.learn(ids); onChanged(); } });
      showToast(bulkResultText(t, 'move', value, data), back);
    }, 'scan.errMove');
  };

  // Done with these cards, once all of them are sent. What still needs a look stays.
  const finish = () => {
    hush();
    adding.send({}, async () => {
      // All of the unit's cards again, not only the new ones: its price is shared once
      // more, over what is left after any taken out and with the prices known by now.
      await link(unlinkedCopies(adding.now.current, unit, from.current.before));
      setOpeningUnit(null);
      adding.change(() => []);
    }, unit ? 'sealed.errLink' : 'scan.errMove');
  };

  return {
    rows: adding.rows, values: adding.values, waiting: adding.waiting, addMore: adding.addMore, addLess: adding.addLess, reread: adding.reread,
    questions: state.questions, note, unit, leaveUnit: () => setOpeningUnit(null), box, chooseBox, found, unsure, failed, hush, typed, answer, instead, took, untook, finish,
  };
}
