import { useState } from 'react';
import { Users } from 'lucide-react';
import { ask } from '../../utils/ask';
import { failureText } from '../../utils/apiError';
import { sendJson } from '../../utils/request';
import { useApi } from '../../utils/useApi';
import { useT } from '../../utils/i18n';
import { joinNames } from '../../utils/translate';
import { usersToAdd } from '../../utils/userChoices';
import UserPicker from './UserPicker';

function People({ title, people, children }) {
  if (!people.length) return null;
  return (
    <div>
      <h4>{title}</h4>
      <ul className="members-list">
        {people.map(one => <li key={one.id}><b>{one.username}</b>{children(one)}</li>)}
      </ul>
    </div>
  );
}

// Who else can manage my cards, and whose I can. Server mode only.
export default function MembersSection({ active, user, onUpdateUser, onOpenCollection, showToast }) {
  const { t } = useT();
  const { data, error, refetch } = useApi('/api/members');
  const choices = useApi('/api/members/choices', null, { enabled: active, deps: [active] });
  const users = choices.data?.users;
  const [typed, setTyped] = useState('');
  const [chosen, setPicked] = useState([]);
  // Without an account that was deleted since.
  const picked = users ? chosen.filter(one => users.some(u => u.id === one.id)) : chosen;
  const [busy, setBusy] = useState(false);

  const change = async (url, method, body, said) => {
    setBusy(true);
    try {
      const { data: now } = await sendJson(url, method, body);
      onUpdateUser({ ...user, helping: now.helping });
      showToast(said);
      refetch();
      return true;
    } catch (err) {
      showToast(failureText(t, err, 'common.errSave'), { error: true });
      return false;
    } finally {
      choices.refetch();
      setBusy(false);
    }
  };

  const add = async (e) => {
    e.preventDefault();
    const adding = usersToAdd(typed, users, picked);
    // Quoted when there are several: a name can have an "and" of its own.
    const name = adding.names.length > 1 ? joinNames(adding.names.map(one => `"${one}"`)) : adding.names[0];
    if (!name || !await ask({ title: t('members.ask', { name }), text: t('members.askText'), yes: t('members.allow'), safe: true })) return;
    if (await change('/api/members', 'POST', adding.body, t('members.added', { name }))) { setTyped(''); setPicked([]); }
  };

  return (
    <div className="glass-panel look-panel">
      <h3>{t('members.title')}</h3>
      <p>{t('members.hint')}</p>
      <form className="members-add" onSubmit={add}>
        <div className="form-group">
          <label htmlFor="members-name">{t('members.users')}</label>
          <UserPicker id="members-name" users={users} picked={picked} onPicked={setPicked} typed={typed} onTyped={setTyped} disabled={busy} />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy || !(typed.trim() || picked.length)}><Users size={16} aria-hidden="true" /> {t('common.add')}</button>
      </form>
      {error && !data && <p>{failureText(t, error, 'members.errLoad')}</p>}
      <People title={t('members.yours')} people={data?.members || []}>
        {(one) => (
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} aria-label={t('members.removeOne', { name: one.username })}
            onClick={() => change(`/api/members/${one.id}`, 'DELETE', undefined, t('members.removed', { name: one.username }))}>{t('common.remove')}</button>
        )}
      </People>
      <People title={t('members.others')} people={data?.helping || []}>
        {(one) => (
          <span>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} aria-label={t('shared.of', { name: one.username })} onClick={() => onOpenCollection(one)}>{t('members.open')}</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} aria-label={t('members.leaveOne', { name: one.username })}
              onClick={async () => {
                if (await ask({ title: t('members.askLeave', { name: one.username }), text: t('members.askLeaveText', { name: one.username }), yes: t('members.leave') })) {
                  change(`/api/members/helping/${one.id}`, 'DELETE', undefined, t('members.left', { name: one.username }));
                }
              }}>{t('members.leave')}</button>
          </span>
        )}
      </People>
    </div>
  );
}
