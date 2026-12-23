import { useState } from 'react';
import { createPortal } from 'react-dom';
import { ListChecks } from 'lucide-react';
import NewList from './cards/NewList';
import { useLists } from '../utils/useLists';
import { useT } from '../utils/i18n';

// "Add to list" for a SelectionBar: the action, and the dialog that names a new list, which
// the page draws beside its bar. `ids` are the cards picked.
export function useListAction({ game, ids, showToast, onDone }) {
  const { t } = useT();
  const { lists, add } = useLists({ game, showToast });
  const [naming, setNaming] = useState(false);
  const put = async (list) => { if (await add(list, ids)) onDone?.(); };
  return {
    action: {
      key: 'list', label: t('lists.addToList'), short: t('panel.list'), Icon: ListChecks, main: true,
      groups: [{ items: [
        { key: 'wishlist', label: t('wishlist.defaultName'), onSelect: () => put(null) },
        ...lists.map(list => ({ key: list.id, label: list.name, onSelect: () => put(list) })),
        { key: 'new', label: t('lists.newListOption'), onSelect: () => setNaming(true) },
      ] }],
    },
    dialog: naming && createPortal(
      <NewList game={game} showToast={showToast} onClose={() => setNaming(false)} onMade={(list) => { setNaming(false); put(list); }} />,
      document.body
    ),
  };
}
