import { useId, useState } from 'react';
import { EyeOff, Heart, Newspaper, UserPlus, Waypoints } from 'lucide-react';
import LegalLinks from '../LegalLinks';
import { isDeviceMode } from '../../apiBase';
import { useT } from '../../utils/i18n';

// What Friends is, before it is on: what gets posted, what never does, and who sees it. It
// stays off until its owner has read this and pressed the button.
//
// An account that had it on (or came with a backup) sees the same page, with how many
// friends are waiting.
const POINTS = [['posts', Newspaper], ['wishlist', Heart], ['private', EyeOff], ['direct', Waypoints], ['here', UserPlus]];

export default function FriendsIntro({ data, user, withCode, onTurnOn }) {
  const { t } = useT();
  const field = useId();
  // A phone's own account is called "admin", a name its owner has never seen.
  const [name, setName] = useState(data.profile?.name || (!isDeviceMode() && user?.username) || '');
  const [busy, setBusy] = useState(false);

  const turnOn = async (e) => {
    e.preventDefault();
    setBusy(true);
    if (!(await onTurnOn({ enabled: true, name, terms: true }))) setBusy(false);
  };

  return (
    <div className="friends-page">
      <form className="friend-panel" onSubmit={turnOn}>
        <h2>{t('friends.introTitle')}</h2>
        {data.known > 0 && <p className="friend-notice">{t('friends.introKnown', { count: data.known })}</p>}
        {withCode && <p className="friend-notice">{t('friends.introCode')}</p>}
        <ul className="friend-points">
          {POINTS.filter(([key]) => key !== 'here' || (!isDeviceMode() && data.profile?.open_here !== false)).map(([key, Icon]) => (
            <li key={key}>
              <Icon size={18} aria-hidden="true" />
              <span>{t(key === 'direct' && data.mode === 'local' ? 'friends.intro.local' : `friends.intro.${key}`)}</span>
            </li>
          ))}
        </ul>
        {isDeviceMode() && <p className="friend-hint">{t('friends.introPhone')}</p>}
        <div className="form-group">
          <label htmlFor={field}>{t('friends.name')}</label>
          <input
            id={field} className="input-control" value={name} maxLength={40} required autoComplete="off"
            onChange={(e) => setName(e.target.value)}
          />
          <span className="friend-hint">{t('friends.nameHint')}</span>
        </div>
        <p className="friend-hint">{t('friends.rules')}</p>
        <p className="friend-hint">{t('friends.agree')} <LegalLinks /></p>
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>{t('friends.turnOn')}</button>
      </form>
    </div>
  );
}
