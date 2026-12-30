import { useId, useState } from 'react';
import Modal from '../Modal';
import { isDeviceMode } from '../../apiBase';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';
import { CONTACT_EMAIL } from '../../utils/repo';
import { Sentence } from './parts';

// Report a post to whoever runs this server (they find it under Admin), which also hides it.
// A phone on its own has nobody who runs it, so there it says who else can be told.
export default function ReportDialog({ post, onReported, onBlock, onClose, showToast }) {
  const { t } = useT();
  const title = useId();
  const field = useId();
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const alone = isDeviceMode();

  const send = async (e) => {
    e.preventDefault();
    setSending(true);
    try {
      await sendJson(`/api/friends/posts/${post.id}/${alone ? 'hide' : 'report'}`, 'POST', { reason });
      showToast(t(alone ? 'friends.hidden' : 'friends.reported'));
      onReported(post);
      onClose();
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
      setSending(false);
    }
  };

  return (
    <Modal onClose={onClose} labelledBy={title} dirty={!!reason.trim()} className="glass-panel friend-dialog is-narrow">
      <h3 id={title}>{t('friends.reportPost')}</h3>
      <p className="friend-hint"><Sentence post={post} /></p>
      <form onSubmit={send}>
        {alone ? (
          <p>{t('friends.reportAlone')} <a href={`mailto:${CONTACT_EMAIL}`}>{t('friends.reportProject', { address: CONTACT_EMAIL })}</a></p>
        ) : (
          <div className="form-group">
            <label htmlFor={field}>{t('friends.reportReason')}</label>
            <textarea id={field} className="input-control" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-autofocus />
            <span className="friend-hint">{t('friends.reportHint')}</span>
          </div>
        )}
        <div className="friend-buttons">
          <button type="submit" className="btn btn-primary" disabled={sending}>{t(alone ? 'friends.hidePost' : 'friends.report')}</button>
          <button type="button" className="btn btn-danger" onClick={() => { onClose(); onBlock(post); }}>{t('friends.blockName', { name: post.name })}</button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}
