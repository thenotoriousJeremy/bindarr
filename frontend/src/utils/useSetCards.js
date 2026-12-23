import { useEffect } from 'react';
import { useApi } from './useApi.js';
import { fetchJson } from './request.js';

const ASK_AGAIN = 10000;

// Every card of a set, with how many of each the user has (GET /api/set-completion), or
// null data while there is no set or it is not here yet. Read again when `trigger` changes.
// A phone that is still writing its game's card list (code catalogue_pending) is asked
// again by itself.
export function useSetCards(set, { active = true, trigger } = {}) {
  const params = set && new URLSearchParams({ game: set.game, set: set.set, ...(set.lang ? { lang: set.lang } : {}) });
  const key = params ? `/api/set-completion?${params}` : null;
  const { data, error, loading, refetch, mutate } = useApi(key, async ({ signal }) => ({ key, ...(await fetchJson(key, { signal })).data }), { deps: [trigger] });
  const pending = error?.body?.code === 'catalogue_pending';
  useEffect(() => {
    if (!pending || !active) return undefined;
    const timer = setInterval(refetch, ASK_AGAIN);
    return () => clearInterval(timer);
  }, [pending, active, refetch]);
  // The last set's stay in `data` until this one's are here.
  const here = key && data?.key === key ? data : null;
  return { data: here, error: key && !here ? error : null, pending, loading: !!key && !here && (loading || pending), refetch, mutate };
}
