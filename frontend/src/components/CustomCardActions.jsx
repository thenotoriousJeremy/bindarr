import { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import CustomCardForm from './CustomCardForm';
import { useT } from '../utils/i18n';
import { apiErrorText } from '../utils/apiError';
import { useApi } from '../utils/useApi';
import { sendJson } from '../utils/request';

// Edit and delete for a custom card, shown to its creator and to admins (the
// server says which, and checks again on the write). onChanged(card) after an
// edit, onChanged(null) after a delete.
export default function CustomCardActions({ cardId, onChanged, showToast }) {
  const { t } = useT();
  const [version, setVersion] = useState(0);
  const { data: card } = useApi(`/api/custom-cards/${encodeURIComponent(cardId)}?v=${version}`);
  const [editing, setEditing] = useState(false);
  if (!card || card.id !== cardId || !card.can_edit) return null;

  const remove = async () => {
    if (!window.confirm(t('customCard.confirmDelete', { name: card.name }))) return;
    try {
      await sendJson(`/api/custom-cards/${encodeURIComponent(cardId)}`, 'DELETE');
      showToast?.(t('customCard.deleted'));
      onChanged?.(null);
    } catch (err) {
      showToast?.(apiErrorText(t, err.body, 'customCard.errDelete'));
    }
  };

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}>
        <Pencil size={13} /> {t('customCard.edit')}
      </button>
      <button type="button" className="btn btn-secondary btn-sm" style={{ color: 'var(--accent-red)' }} onClick={remove}>
        <Trash2 size={13} /> {t('customCard.delete')}
      </button>
      {editing && (
        <CustomCardForm card={card} showToast={showToast} onClose={() => setEditing(false)}
          onSaved={(saved) => { setEditing(false); setVersion((v) => v + 1); onChanged?.(saved); }} />
      )}
    </div>
  );
}
