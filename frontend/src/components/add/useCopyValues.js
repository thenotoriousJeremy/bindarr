import { useCallback, useEffect, useRef, useState } from 'react';
import { placeOfCopy } from '../../utils/finder';
import { sendJson } from '../../utils/request';

const AT_ONCE = 500;

// What copies just added are worth and where they are, by copy id: [values, learn(ids)].
// Asked for together a moment later, so a run of numbers costs one request more and not one
// per number.
export function useCopyValues() {
  const [values, setValues] = useState(() => new Map());
  const wanted = useRef(new Set());
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const learn = useCallback((ids) => {
    ids.forEach(id => { if (id != null) wanted.current.add(id); });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const entryIds = [...wanted.current].slice(0, AT_ONCE);
      entryIds.forEach(id => wanted.current.delete(id));
      if (!entryIds.length) return;
      if (wanted.current.size) learn([]);
      sendJson('/api/collection/lookup', 'POST', { entry_ids: entryIds })
        .then(({ data }) => setValues(before => {
          const next = new Map(before);
          for (const row of data || []) next.set(row.entry_id, { amount: row.price_trend, currency: row.price_currency, place: placeOfCopy(row) });
          return next;
        }))
        .catch(() => { /* the copies are in; only what they are worth stays unsaid */ });
    }, 300);
  }, []);
  return [values, learn];
}
