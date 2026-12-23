import { useEffect, useRef, useState } from 'react';
import { useApi } from '../../utils/useApi';
import { fetchJson } from '../../utils/request';
import { isOffline } from '../../utils/offline';
import { nextLook, shelfUrl } from '../../utils/friendsView';

// Something on a friend's shelf (GET /api/friends/people/:id/shelf), or on one's own
// without a friend. `ask` is the question as the server reads it.
//
// A friend elsewhere is asked over the network, and the server does not wait for them: until
// their answer is here it says `waiting`, and this asks it again, less and less often. An
// answer from a little earlier is shown meanwhile. `whole`: every page of a container in one.
export function useShelf(friend, ask, { active = true, whole = false } = {}) {
  const url = shelfUrl(friend, ask);
  const [looks, setLooks] = useState({ url, n: 0 });
  const n = looks.url === url ? looks.n : 0;
  const { data, error, refetch } = useApi(url, async ({ signal }) => {
    const read = async (from) => (await fetchJson(shelfUrl(friend, from ? { ...ask, from } : ask), { signal })).data;
    const first = await read(0);
    let last = first;
    let { cards = [], waiting = false } = first;
    while (whole && last.next) {
      last = await read(last.next);
      waiting = waiting || !!last.waiting;
      if (!last.cards) break;
      cards = [...cards, ...last.cards];
    }
    return { url, ...first, cards, waiting, ...(whole ? { missing: !last.cards && !first.refused } : {}) };
  }, { enabled: active });
  // The question before this one stays in `data` until the new one is answered.
  const shown = data?.url === url ? data : null;

  const latest = useRef(refetch);
  latest.current = refetch;
  const wait = active && shown ? nextLook(shown, n) : null;
  useEffect(() => {
    if (wait === null) return undefined;
    const timer = setTimeout(() => {
      if (!document.hidden && !isOffline()) latest.current();
      setLooks({ url, n: n + 1 });
    }, wait);
    return () => clearTimeout(timer);
  }, [wait, n, url]);

  return { shown, error, refetch };
}
