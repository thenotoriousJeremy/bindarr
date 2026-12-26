import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import MenuButton from '../MenuButton';
import { sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { askText } from '../../utils/ask';
import { trashUndo, undoToast } from '../../utils/undo';
import { useT } from '../../utils/i18n';

// Rename a saved view, or delete it. `onBack` is told when a deleted one is back.
export default function ViewMenu({ own, onSaved, onGone, onBack, showToast, buttonClassName = 'finder-tool', children }) {
  const { t } = useT();
  const run = async (fn) => { try { await fn(); } catch (err) { showToast(failureText(t, err, 'views.errSave'), { error: true }); } };
  const rename = async () => {
    const name = await askText({ title: t('common.rename'), label: t('views.namePlaceholder'), value: own.name, max: 60, yes: t('common.save') });
    if (name && name !== own.name) run(async () => { await sendJson(`/api/views/${own.id}`, 'PUT', { name }); onSaved(own.id); });
  };
  const remove = () => run(async () => {
    const { data } = await sendJson(`/api/views/${own.id}`, 'DELETE');
    showToast(t('toast.deleted', { name: own.name }), undoToast(trashUndo(data), { showToast, t, onDone: () => onBack(own.id) }));
    onGone();
  });
  return (
    <MenuButton label={t('views.menu')} buttonClassName={buttonClassName} groups={[{ items: [
      { key: 'rename', label: t('common.rename'), Icon: Pencil, onSelect: rename },
      { key: 'delete', label: t('common.delete'), Icon: Trash2, onSelect: remove, danger: true },
    ] }]}>{children || <MoreHorizontal size={18} aria-hidden="true" />}</MenuButton>
  );
}
