import { addCardsToList } from './listsApi';
import { useApi } from './useApi';
import { wishlist } from './wishlist';
import { useT } from './i18n';

// The lists a card of `game` can go on, and adding cards to one. The default Wishlist is
// always there, even before it exists: adding to it (`null`) makes it, through
// utils/wishlist.js, so the hearts see it.
export function useLists({ game, showToast }) {
  const { t } = useT();
  const { data, refetch } = useApi('/api/lists');
  const all = Array.isArray(data) ? data : [];
  const lists = all.filter(l => !l.is_default && (!l.game || !game || l.game === game));

  const add = async (list, ids) => {
    if (!ids.length) return false;
    const { added, already, failed, error } = list ? await addCardsToList(list.id, ids) : await wishlist.add(ids);
    refetch();
    if (list) showToast?.(added ? t('lists.addedToList', { count: added, name: list.name }) : error || t('lists.errAddCard'), { error: !added });
    else if (added && failed.length) showToast?.(t('wishlist.addedSomeFailed', { count: added, failed: failed.length }), { error: true });
    else if (added) showToast?.(t('wishlist.addedMany', { count: added }));
    else showToast?.(already ? t('wishlist.alreadyAll') : error || t('wishlist.errUpdate'), { error: !already });
    return !!(added || already);
  };
  return { lists, add, refetch };
}
