import { useCallback, useEffect, useRef, useState } from 'react';
import { sendJson } from '../../utils/request';

const AT_ONCE = 500;

// What copies just added are worth, by copy id: [values, learn(ids)]. Asked for together a
// moment later, so a run of numbers costs one request more and not one per number.
export function useCopyValues() {
  const [values, setValues] = useState(() => new Map());
  const wanted = useRef([]);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const learn = useCallback((ids) => {
    wanted.current.push(...ids.filter(id => id != null));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const entryIds = wanted.current.splice(0, AT_ONCE);
      if (wanted.current.length) learn([]);
      sendJson('/api/collection/lookup', 'POST', { entry_ids: entryIds })
        .then(({ data }) => setValues(before => {
          const next = new Map(before);
          for (const row of data || []) next.set(row.entry_id, { amount: row.price_trend, currency: row.price_currency });
          return next;
        }))
        .catch(() => { /* the copies are in; only what they are worth stays unsaid */ });
    }, 300);
  }, []);
  return [values, learn];
}
