import { fetchJson } from './request';
import { useApi } from './useApi';

// The sets a picker offers in one card language. `sets` is what /api/sets gives without one,
// the English list; any other language has a Pokémon list of its own.
export function useSetsIn(lang, sets) {
  const url = lang === 'en' ? null : `/api/sets?game=pokemon&lang=${lang}`;
  const { data } = useApi(url && `sets-in:${url}`, async ({ signal }) => ({ url, list: (await fetchJson(url, { signal })).data }));
  if (!url) return sets;
  return data?.url === url ? data.list : [];
}
