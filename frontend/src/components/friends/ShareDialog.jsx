import { useId, useState } from 'react';
import { useApi } from '../../utils/useApi';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';
import Modal from '../Modal';
import './friends.css';

// Post one of one's containers, with a note. Opened on the Friends page, where the container
// is chosen, and in Storage for the one that is open (`location`).
export default function ShareDialog({ location = null, onShared, onClose, showToast }) {
  const { t } = useT();
  const title = useId();
  const field = useId();
  const { data, error } = useApi('/api/friends/shelf?view=shelves', undefined, { enabled: !location });
  const [chosen, setChosen] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const boxes = data?.boxes || [];
  const id = location ? location.id : Number(chosen) || boxes[0]?.id;

  const send = async (e) => {
    e.preventDefault();
    setSending(true);
    try {
      await sendJson('/api/friends/shares', 'POST', { location_id: id, note });
      showToast(t('friends.share.posted'));
      onShared?.();
      onClose();
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
      setSending(false);
    }
  };

  return (
    <Modal onClose={onClose} labelledBy={title} dirty={!!note.trim()} className="glass-panel friend-dialog is-narrow">
      <h3 id={title}>{location ? t('friends.share.titleOf', { box: location.name }) : t('friends.share.title')}</h3>
      {error && <p role="alert" className="friend-problem">{apiErrorText(t, error.body, 'friends.errLoad')}</p>}
      {!location && !data && !error && <div className="spinner" aria-label={t('common.loading')} />}
      {!location && data && !boxes.length && <p>{t('friends.share.noBoxes')}</p>}
      {id && (
        <form onSubmit={send} className="friend-trade-form">
          {!location && (
            <div className="form-group">
              <label htmlFor={`${field}box`}>{t('friends.share.which')}</label>
              <select id={`${field}box`} className="select-control" value={chosen || id} onChange={(e) => setChosen(e.target.value)}>
                {boxes.map(box => <option key={box.id} value={box.id}>{box.name} ({box.count})</option>)}
              </select>
            </div>
          )}
          <div className="form-group">
            <label htmlFor={field}>{t('friends.share.note')}</label>
            <textarea id={field} className="input-control" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} data-autofocus />
          </div>
          <p className="friend-hint">{t('friends.share.hint')}</p>
          <div className="friend-buttons">
            <button type="submit" className="btn btn-primary" disabled={sending}>{t('friends.share.post')}</button>
            <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
