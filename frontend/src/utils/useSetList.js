import { useEffect } from 'react';
import { useApi } from './useApi.js';
import { fetchJson } from './request.js';

const ASK_AGAIN = 10000;
const NONE = [];

// A game's sets, oldest first; per card language for Pokémon, as Japan has sets the West
// never sees. `pending` while a phone is still writing the list of a game from TCGplayer's
// catalogue: it is asked for again until it is there. `loading` until the first answer.
export function useSetList(game, lang = 'en', { active = true } = {}) {
  const key = `sets:${game}:${lang}`;
  const { data, error, refetch } = useApi(key, async ({ signal }) => {
    const { data: rows, res } = await fetchJson(`/api/sets?game=${encodeURIComponent(game)}&lang=${encodeURIComponent(lang)}`, { signal });
    return { key, sets: (Array.isArray(rows) ? rows : []).filter(s => !s.game || s.game === game), pending: res.headers?.get('X-Catalogue-Pending') === '1' };
  });
  // The last game's stay in `data` until this one's are here.
  const here = data?.key === key ? data : null;
  const pending = !!here?.pending;
  useEffect(() => {
    if (!pending || !active) return undefined;
    const timer = setInterval(refetch, ASK_AGAIN);
    return () => clearInterval(timer);
  }, [pending, active, refetch]);
  return { sets: here?.sets || NONE, loading: !here && !error, pending, error: here ? null : error, refetch };
}

// The sets someone has cards of, most first; read again when `trigger` changes.
export function useOwnSets(game, trigger) {
  const key = `own-sets:${game}`;
  const { data } = useApi(key, async ({ signal }) => {
    const { data: rows } = await fetchJson(`/api/set-completion/sets?game=${encodeURIComponent(game)}`, { signal });
    return { key, sets: Array.isArray(rows) ? rows : [] };
  }, { deps: [trigger] });
  return data?.key === key ? data.sets : NONE;
}
