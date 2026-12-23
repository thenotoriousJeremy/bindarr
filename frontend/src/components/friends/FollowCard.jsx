import { useState } from 'react';
import { Check, Rss, X } from 'lucide-react';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';
import { AvatarLink } from './parts';

// Following Jeremy, who makes Bindarr (backend/src/friends/follow.js): what it is, and the
// button that starts or ends it. It goes one way, and says so before it is pressed.
//
//   follow     from GET /api/friends: { name, picture, offered, following, problem }, or null where it is off
//   onChanged  told when it was started or ended, to read again what depends on it
//   onVisit    opens their page, once they are followed
//   onDismiss  puts an offer away (FollowOffer.jsx)
export default function FollowCard({ follow, onChanged, onVisit, onDismiss, showToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  if (!follow) return null;
  const { name, picture, following, problem } = follow;
  const who = t('friends.follow.who', { name });

  const change = async () => {
    setBusy(true);
    try {
      await sendJson('/api/friends/follow', following ? 'DELETE' : 'POST');
      showToast?.(t(following ? 'friends.follow.ended' : 'friends.follow.started', { name }));
      await onChanged();
    } catch (err) {
      showToast?.(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="friend-row">
      <AvatarLink name={name} picture={picture} onClick={onVisit} />
      <div className="friend-row-who">
        <div className="friend-row-name">{onVisit ? <button type="button" className="friend-name" onClick={onVisit}>{who}</button> : who}</div>
        <div className="friend-row-status">{t('friends.follow.hint', { name })}</div>
        {problem && <div className="friend-row-status friend-problem">{t('friends.follow.problem')}</div>}
      </div>
      <div className="friend-row-actions">
        {following && <span className="friend-following"><Check size={15} aria-hidden="true" /> {t('friends.follow.on')}</span>}
        <button type="button" className={`btn btn-${following ? 'secondary' : 'primary'}`} disabled={busy} onClick={change}>
          {following ? t('friends.follow.stop') : <><Rss size={16} aria-hidden="true" /> {t('friends.follow.start')}</>}
        </button>
        {onDismiss && <button type="button" className="friend-menu-button" onClick={onDismiss} aria-label={t('common.close')}><X size={18} /></button>}
      </div>
    </div>
  );
}
