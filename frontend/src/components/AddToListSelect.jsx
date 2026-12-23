import { useState } from 'react';
import { createPortal } from 'react-dom';
import NewList from './cards/NewList';
import { useLists } from '../utils/useLists';
import { useT } from '../utils/i18n';

// "Add to list" as a select: the Wishlist, the lists that take the card's game, and a new
// one.
export default function AddToListSelect({ cardIds, game, showToast, disabled = false, className = 'select-control', style }) {
  const { t } = useT();
  const { lists, add, refetch } = useLists({ game, showToast });
  const [naming, setNaming] = useState(false);
  const choose = (value) => {
    if (value === 'new') setNaming(true);
    else if (value) add(lists.find(l => String(l.id) === value) || null, cardIds);
  };
  return (
    <>
      <select className={className} value="" disabled={disabled} onFocus={refetch} onChange={(e) => choose(e.target.value)} style={style} aria-label={t('lists.addToList')}>
        <option value="">{t('lists.addToList')}</option>
        <option value="wishlist">{t('wishlist.defaultName')}</option>
        {lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        <option value="new">{t('lists.newListOption')}</option>
      </select>
      {naming && createPortal(
        <NewList game={game} showToast={showToast} onClose={() => setNaming(false)} onMade={(list) => { setNaming(false); add(list, cardIds); }} />,
        document.body
      )}
    </>
  );
}
