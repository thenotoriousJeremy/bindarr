import { useId, useState } from 'react';
import { Check, UserPlus } from 'lucide-react';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { friendsStatus } from '../../utils/friendsStatus';
import { useT } from '../../utils/i18n';
import LegalLinks from '../LegalLinks';
import AddFriendDialog from './AddFriendDialog';
import FollowCard from './FollowCard';
import FollowOffer from './FollowOffer';
import './friends.css';

// The first-run wizard's step about friends (SetupWizard.jsx): turn it on, under which name,
// and then somebody to follow or add. Nothing is on until its button is pressed, and going
// on without pressing it leaves it off. The same choices are on the Feed page, for the
// members of a server, who never see the wizard.
const POINTS = ['posts', 'private', 'here'];

export default function SetupFriends({ data, user, onChanged, showToast }) {
  const { t } = useT();
  const field = useId();
  const [name, setName] = useState(user?.username || '');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  if (!data) return <div className="spinner" aria-label={t('common.loading')} />;

  if (!data.profile?.enabled) {
    const turnOn = async (e) => {
      e.preventDefault();
      setBusy(true);
      try {
        await sendJson('/api/friends/profile', 'PUT', { enabled: true, name, terms: true });
        await onChanged();
        friendsStatus.check();
      } catch (err) {
        showToast?.(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
      } finally {
        setBusy(false);
      }
    };
    return (
      <form className="setup-friends" onSubmit={turnOn}>
        <ul>{POINTS.map(key => <li key={key}>{t(`friends.intro.${key}`)}</li>)}</ul>
        <div className="form-group">
          <label htmlFor={field}>{t('friends.name')}</label>
          <input id={field} className="input-control" value={name} maxLength={40} required autoComplete="off" onChange={(e) => setName(e.target.value)} />
          <span className="friend-hint">{t('friends.nameHint')}</span>
        </div>
        <p className="friend-hint">{t('friends.rules')}</p>
        <p className="friend-hint">{t('friends.agree')} <LegalLinks /></p>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !name.trim()}>{t('friends.turnOn')}</button>
        <p className="friend-hint">{t('setup.friends.later')}</p>
      </form>
    );
  }

  // On without having agreed to the terms: before anybody can be added.
  if (data.profile.terms === false) {
    const agree = async () => {
      setBusy(true);
      try {
        await sendJson('/api/friends/profile', 'PUT', { enabled: true, terms: true });
        await onChanged();
      } catch (err) {
        showToast?.(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
      } finally {
        setBusy(false);
      }
    };
    return (
      <div className="setup-friends">
        <p>{t(data.profile.by_server ? 'friends.byServer' : 'friends.termsAsk', { name: data.profile.name })} <LegalLinks /></p>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={agree}>{t('friends.agreeButton')}</button>
        <p className="friend-hint">{t('setup.friends.later')}</p>
      </div>
    );
  }

  const added = () => { setAdding(false); onChanged(); };
  return (
    <>
      <div className="setup-friends">
        <p className="friend-following"><Check size={15} aria-hidden="true" /> {t('setup.friends.on', { name: data.profile.name })}</p>
        {data.follow?.following
          ? <FollowCard follow={data.follow} onChanged={onChanged} showToast={showToast} />
          : <FollowOffer follow={data.follow} onChanged={onChanged} showToast={showToast} />}
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAdding(true)}><UserPlus size={14} aria-hidden="true" /> {t('friends.add')}</button>
        {data.mode === 'on' && <p className="friend-hint">{data.address ? t('setup.friends.reachable', { address: data.address }) : t('friends.addressNone')}</p>}
      </div>
      {adding && <AddFriendDialog data={data} code={null} onAdded={added} onClose={() => setAdding(false)} onMade={onChanged} showToast={showToast} />}
    </>
  );
}
