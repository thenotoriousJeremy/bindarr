import { useState } from 'react';
import { X } from 'lucide-react';
import Modal from '../Modal';
import { sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { currentGame } from '../../utils/currentGame';
import { useT } from '../../utils/i18n';

// A name, and the list is there: of `game`, or the one the app is in, or made in All games
// of any.
export default function NewList({ game, onMade, onClose, showToast }) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const make = async (e) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const { data } = await sendJson('/api/lists', 'POST', { name: name.trim(), game: game || currentGame() || null });
      onMade(data);
    } catch (err) {
      showToast(failureText(t, err, 'lists.errCreate'), { error: true });
      setBusy(false);
    }
  };
  return (
    <Modal onClose={onClose} label={t('lists.newList')} dirty={!!name.trim() && !busy} className="glass-panel cards-dialog">
      <div className="add-sheet-head">
        <h2>{t('lists.newList')}</h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      <p>{t('lists.newHint')}</p>
      <form className="cards-save" onSubmit={make}>
        <input className="input-control" data-autofocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder={t('lists.namePlaceholder')} aria-label={t('lists.name')} />
        <button type="submit" className="btn btn-primary" disabled={!name.trim() || busy}>{t('lists.make')}</button>
      </form>
    </Modal>
  );
}
