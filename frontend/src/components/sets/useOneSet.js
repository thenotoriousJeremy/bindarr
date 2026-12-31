import { useEffect, useRef, useState } from 'react';
import { displayName, langName } from '../../utils/languages';
import { hasFinishes, printingLabel } from '../../utils/cardOptions';
import { addsFor, adjustOwned, bulkAddBatches } from '../../utils/setCompletion';
import { apiErrorText } from '../../utils/apiError';
import { fetchJson, isAbortError, LatestRequest, sendJson } from '../../utils/request';
import { addedUndo, undoToast } from '../../utils/undo';
import { useStableCallback, useStableHandlers } from '../../utils/useStableCallback';
import { useT } from '../../utils/i18n';

// Cards per bulk-add request: one finish per request, and few cards per request, because
// a card the set's listing only sketched is fetched whole as it is added, and a long
// request is one a proxy cuts off.
const BULK_BATCH = 50;

// One set with what is owned of it (GET /api/set-completion), and counting its cards up
// and down. The counting is the server's; a − or + changes the count on screen at once,
// and the set is read again when nothing is left in flight, so a run of quick taps does
// not flicker back through every answer in between. A read already under way when a tap
// lands is dropped: it cannot know about it. `trigger` changes when cards changed
// elsewhere. `adding` is an add of many under way, { done, total } copies.
export function useOneSet({ game, set, lang, active, trigger, onUpdate, showToast }) {
  const { t } = useT();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(null);
  const reads = useRef(null);
  reads.current ||= new LatestRequest();
  const inFlight = useRef(0);

  const load = useStableCallback(async ({ refresh = false } = {}) => {
    const { signal, isLatest } = reads.current.begin();
    setLoading(true);
    const params = new URLSearchParams({ set, game, lang, ...(refresh ? { refresh: '1' } : {}) });
    try {
      const { data: body } = await fetchJson(`/api/set-completion?${params}`, { signal });
      if (!isLatest()) return;
      setData(body);
      setError(null);
    } catch (err) {
      if (!isLatest() || isAbortError(err)) return;
      setError(err);
    }
    setLoading(false);
  });
  useEffect(() => { load(); }, [trigger, load]);
  useEffect(() => () => reads.current.cancel(), []);

  // A phone writes the whole card list of a game from TCGplayer's catalogue when it is
  // first needed: asked again until it is there.
  const pending = error?.body?.code === 'catalogue_pending';
  useEffect(() => {
    if (!pending || !active) return undefined;
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, [pending, active, load]);

  const reread = () => { if (onUpdate) onUpdate(); else load(); };
  const shift = (cardId, printing, delta) => setData(prev => prev && { ...prev, cards: adjustOwned(prev.cards, cardId, printing, delta) });
  const change = async (run) => {
    inFlight.current += 1;
    reads.current.cancel();
    setLoading(false);
    try { await run(); } finally {
      inFlight.current -= 1;
      if (inFlight.current === 0) reread();
    }
  };
  // A copy added here: Near Mint, in the set's own language.
  const newCopy = () => ({ condition: 'Near Mint', language: langName(data?.lang || lang), game });

  const actions = useStableHandlers({
    load,
    // Unless a change is being saved: the set is read when it is.
    reload: () => { if (inFlight.current === 0) load(); },
    // `say`: with a word about it and the way back, where there is no − beside the +.
    addOne: (card, printing, say = false) => {
      shift(card.id, printing, 1);
      return change(async () => {
        try {
          const { data: body } = await sendJson('/api/collection', 'POST', { ...newCopy(), card_id: card.id, quantity: 1, printing, location_id: null });
          if (say) showToast(t('sets.addedOne', { name: displayName(card) }), undoToast(addedUndo(body.ids), { showToast, t, onDone: reread }));
        } catch (err) {
          showToast(apiErrorText(t, err.body, 'apiError.addFailed'), { error: true });
        }
      });
    },
    // Which copy goes is the server's choice (POST /set-completion/remove): one in no
    // container first, then the newest. It goes to the trash, so the toast can undo it.
    removeOne: (card, printing) => {
      shift(card.id, printing, -1);
      return change(async () => {
        try {
          const { data: body } = await sendJson('/api/set-completion/remove', 'POST', { card_id: card.id, printing });
          showToast(
            hasFinishes(card.game) ? t('addFlow.removedOne', { name: displayName(card), finish: printingLabel(t, body.printing, card.game) }) : t('lists.removed', { name: displayName(card) }),
            undoToast(body.trash_batch ? { kind: 'trash', batch: body.trash_batch } : null, { showToast, t, onDone: reread }),
          );
        } catch (err) {
          showToast(err.body?.code === 'no_copy' ? t('addFlow.noCopyToRemove') : apiErrorText(t, err.body, 'addFlow.errRemove'), { error: true });
        }
      });
    },
    // One copy each of the selected cards ('selected') or of everything missing
    // ('missing'). Answers how many went in.
    addMany: async (mode, { selected, variants }) => {
      if (!data || adding) return 0;
      const adds = addsFor(data.cards, { mode, selected, variants, game });
      if (!adds.length) { showToast(t(mode === 'selected' ? 'search.errNoneSelected' : 'sets.nothingMissing')); return 0; }
      const ids = [];
      setData(prev => prev && { ...prev, cards: adds.reduce((cards, a) => adjustOwned(cards, a.card_id, a.printing, 1), prev.cards) });
      setAdding({ done: 0, total: adds.length });
      let done = 0;
      let added = 0;
      let failed = 0;
      let why = null;
      await change(async () => {
        for (const batch of bulkAddBatches(adds, BULK_BATCH)) {
          try {
            const { data: body } = await sendJson('/api/collection/bulk-add', 'POST', { ...newCopy(), card_ids: batch.card_ids, quantity: 1, printing: batch.printing });
            added += Number(body?.added) || 0;
            ids.push(...(body?.ids || []));
            const refused = Array.isArray(body?.failed) ? body.failed : [];
            failed += refused.length;
            why ||= refused[0]?.error || null;
          } catch (err) {
            failed += batch.card_ids.length;
            why ||= apiErrorText(t, err.body, 'search.errAddCards');
          }
          done += batch.card_ids.length;
          setAdding({ done, total: adds.length });
        }
        setAdding(null);
      });
      showToast(failed
        ? t('addFlow.addedSomeFailed', { count: added, failed, error: why || t('search.errAddCards') })
        : t('addFlow.addedCopies', { count: added }), undoToast(addedUndo(ids), { showToast, t, onDone: reread }));
      return added;
    },
  });

  return { data, error, loading, pending, adding, ...actions };
}
