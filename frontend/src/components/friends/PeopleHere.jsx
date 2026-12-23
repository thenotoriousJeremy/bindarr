import { useState } from 'react';
import { UserPlus } from 'lucide-react';
import { useApi } from '../../utils/useApi';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { isDeviceMode } from '../../apiBase';
import { useT } from '../../utils/i18n';
import { Avatar } from './parts';

// The people on this server with Friends on who are no friends yet. One press adds them,
// or asks the ones who want to be asked first. `friends` is only there to read the list again.
export default function PeopleHere({ friends, onAdded, showToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const known = friends.map(friend => friend.id).join();
  const { data: people, refetch } = useApi('/api/friends/directory', undefined, { enabled: !isDeviceMode(), deps: [known] });
  if (!people) return null;
  // Everybody else turned it off, or an admin did for all of them: say so to somebody new.
  if (!people.length) return friends.some(friend => friend.here) ? null : <p className="friend-hint">{t('friends.nobodyHere')}</p>;

  const add = async (person) => {
    setBusy(true);
    try {
      onAdded((await sendJson('/api/friends/people', 'POST', { user_id: person.id })).data);
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
      refetch();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <h3 className="friend-group">{t('friends.onThisServer')}</h3>
      <ul className="friend-rows">
        {people.map(person => (
          <li key={person.id} className="friend-row">
            <Avatar name={person.name} picture={person.picture} />
            <div className="friend-row-who friend-row-name">{person.name}</div>
            <button type="button" className={`btn btn-${person.open ? 'primary' : 'secondary'}`} disabled={busy} onClick={() => add(person)}>
              {person.open ? <><UserPlus size={16} aria-hidden="true" /> {t('common.add')}</> : t('friends.ask')}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
