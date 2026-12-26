import { useMemo } from 'react';
import { LEGACY_GAME } from '../../utils/games';
import { pocketNumbers } from '../../utils/keptPockets';
import { fetchJson } from '../../utils/request';
import { useApi } from '../../utils/useApi';

// The cards the empty pockets of a binder with fixed slots are kept for: Map of page id ->
// Map of 0-based pocket -> { number, card }. `card` comes once the set's list is read, and
// not for a set the app has no list of.
export function useKeptPockets(location, compartments, setsList) {
  const kept = useMemo(() => pocketNumbers(location, compartments), [location, compartments]);
  const ids = kept.sets.map(id => `${id}:${kept.langs[id]}`).join('|');
  const { data } = useApi(ids ? `kept-pockets:${ids}` : null, async ({ signal }) => {
    const lists = await Promise.all(kept.sets.map(async (id) => {
      const set = setsList.find(s => s.id === id);
      const params = new URLSearchParams({ set: id, game: set?.game || LEGACY_GAME, lang: kept.langs[id] });
      try { return [id, (await fetchJson(`/api/set-completion?${params}`, { signal })).data.cards]; } catch { return [id, []]; }
    }));
    return Object.fromEntries(lists.map(([id, cards]) => [id, new Map((cards || []).map(c => [parseInt(c.number, 10), c]))]));
  }, { enabled: setsList.length > 0 });
  return useMemo(() => {
    const pages = new Map();
    for (const { page, pocket, set, number } of kept.pockets) {
      if (!pages.has(page)) pages.set(page, new Map());
      pages.get(page).set(pocket, { number, card: data?.[set]?.get?.(number) || null });
    }
    return pages;
  }, [kept, data]);
}
