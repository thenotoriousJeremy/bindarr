import { memo, useEffect, useState } from 'react';
import { Newspaper, SlidersHorizontal, UserPlus, Users } from 'lucide-react';
import { useApi } from '../../utils/useApi';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';
import { useStableCallback } from '../../utils/useStableCallback';
import { friendsStatus } from '../../utils/friendsStatus';
import { useFriendsStatus } from '../../utils/useFriendsStatus';
import { takeCode } from '../../utils/friendsView';
import AddFriendDialog from './AddFriendDialog';
import Feed from './Feed';
import FriendList from './FriendList';
import FriendSettings from './FriendSettings';
import FriendsIntro from './FriendsIntro';
import './friends.css';

// The Friends page: what friends added to their collections, who they are, and what one
// shares oneself. How it works underneath is in docs/friends.md.
//
// One overview (GET /api/friends) feeds all three views, and the feed asks for its posts
// itself (useFeed.js). They are read again when there is news (utils/friendsStatus.js) and
// after anything done here.
const VIEWS = [['feed', Newspaper], ['people', Users], ['settings', SlidersHorizontal]];

// Somebody just asked or called has answered within seconds, or cannot be reached. The
// server does not wait for that, so the page looks again a few times (seconds apart).
const LOOK_AGAIN = [1.5, 1.5, 2, 3, 4, 5];

function Friends({ active = true, user, showToast }) {
  const { t } = useT();
  const { news, unread, held, requests, reactions } = useFriendsStatus();
  const { data, error, refetch, mutate } = useApi('/api/friends', undefined, { enabled: active, deps: [news] });
  const [view, setView] = useState('feed');
  const [who, setWho] = useState('');         // whose posts the feed shows
  const [adding, setAdding] = useState(false);
  const [code, setCode] = useState(null);     // a friend code that came in a link
  const [looking, setLooking] = useState(null);   // { id, asked, last, step } of a friend to look at again
  const on = !!data?.profile?.enabled;

  useEffect(() => { if (active) friendsStatus.check({ ifOlderThan: 5000 }); }, [active]);

  // Taken out of the address, so that going back or reloading does not bring it up again. It
  // is only filled in: a link somebody sent must not make a friend by being opened.
  useEffect(() => {
    if (!active) return undefined;
    const take = () => {
      const found = takeCode(window.location.hash);
      if (!found) return;
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
      setCode(found);
    };
    take();
    window.addEventListener('hashchange', take);
    return () => window.removeEventListener('hashchange', take);
  }, [active]);

  useEffect(() => {
    if (!looking) return undefined;
    const timer = setTimeout(async () => {
      await refetch();
      setLooking(now => (now && now.step + 1 < LOOK_AGAIN.length ? { ...now, step: now.step + 1 } : null));
    }, LOOK_AGAIN[looking.step] * 1000);
    return () => clearTimeout(timer);
  }, [looking, refetch]);

  // There is nothing left to wait for once they said yes, or were reached. What they had
  // for us is here by then, so the numbers on the tabs are read as well.
  const answered = looking && data?.friends?.find(friend => friend.id === looking.id
    && (looking.asked ? friend.status === 'friends' : friend.last > looking.last));
  const greet = (friend) => showToast(t('friends.nowFriends', { name: friend.name }));
  const found = useStableCallback((friend) => {
    if (looking.asked) greet(friend);
    setLooking(null);
    friendsStatus.check();
  });
  useEffect(() => { if (answered) found(answered); }, [answered, found]);

  // Do something, say so, and read everything again. Resolves to the answer, or null when it
  // did not work, which has been said by then.
  const act = useStableCallback(async (work, said, vars) => {
    try {
      const { data: answer } = await work();
      if (said) showToast(t(said, vars));
      return answer || {};
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'friends.errAction'));
      return null;
    } finally {
      refetch();
      friendsStatus.check();
    }
  });

  // PUT /profile answers with the new overview.
  const save = useStableCallback(async (changes) => {
    try {
      const { data: next } = await sendJson('/api/friends/profile', 'PUT', changes);
      mutate(next);
      friendsStatus.check();
      return true;
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'friends.errAction'));
      return false;
    }
  });

  const block = useStableCallback((friend) => window.confirm(t('friends.confirmBlock', { name: friend.name }))
    && act(() => sendJson(`/api/friends/people/${friend.id}/block`, 'POST'), 'friends.nowBlocked', { name: friend.name }));

  if (!data) {
    return error ? (
      <div className="friends-page">
        <p role="alert" className="friend-problem">
          {apiErrorText(t, error.body, 'friends.errLoad')} <button type="button" className="btn btn-secondary" onClick={refetch}>{t('friends.retry')}</button>
        </p>
      </div>
    ) : <div className="spinner" aria-label={t('common.loading')} />;
  }
  if (!data.mode || data.mode === 'off') return <div className="friends-page"><p className="friend-empty">{t('apiError.friendsOffHere')}</p></div>;
  if (!on) return <FriendsIntro data={data} user={user} withCode={!!code} onTurnOn={save} />;

  const closeAdd = () => { setAdding(false); setCode(null); };
  const added = (friend) => {
    closeAdd();
    setView('people');
    if (friend.status === 'friends') greet(friend);
    else if (friend.address) setLooking({ id: friend.id, asked: true, last: 0, step: 0 });
    refetch();
  };
  const seePosts = (friend) => { setWho(friend.id); setView('feed'); };
  // How much is waiting in a view that is not open.
  const waiting = { feed: view === 'feed' ? 0 : unread + held + reactions, people: requests, settings: 0 };

  return (
    <div className="friends-page">
      <div className="friends-bar">
        <div className="sub-nav-tabs" role="group" aria-label={t('nav.friends')}>
          {VIEWS.map(([key, Icon]) => (
            <button key={key} type="button" aria-pressed={view === key} className={`sub-nav-tab${view === key ? ' active' : ''}`} onClick={() => setView(key)}>
              <Icon size={18} aria-hidden="true" />
              <span>{t(`friends.view.${key}`)}</span>
              {waiting[key] > 0 && <span className="tab-count-badge has-unsorted">{waiting[key]}</span>}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
          <UserPlus size={18} aria-hidden="true" /> <span>{t('friends.add')}</span>
        </button>
      </div>

      {data.friends.some(friend => friend.problem === 'elsewhere') && (
        <div className="friend-notice" role="status">
          <p>{t('friends.elsewhere')}</p>
          <button
            type="button" className="btn btn-secondary"
            onClick={() => window.confirm(t('friends.confirmTakeOver')) && act(() => sendJson('/api/friends/take-over', 'POST'), 'friends.tookOver')}
          >
            {t('friends.takeOver')}
          </button>
        </div>
      )}

      {view === 'feed' && (
        <Feed data={data} active={active} who={who} onWho={setWho} act={act} onBlock={block} onAdd={() => setAdding(true)} showToast={showToast} />
      )}
      {view === 'people' && (
        <FriendList
          data={data} active={active} refetch={refetch} act={act} onBlock={block} onSeePosts={seePosts} onAdd={() => setAdding(true)}
          onCalled={(friend) => setLooking({ id: friend.id, asked: false, last: friend.last || 0, step: 0 })}
        />
      )}
      {view === 'settings' && <FriendSettings data={data} onSave={save} showToast={showToast} />}

      {(adding || code) && <AddFriendDialog data={data} code={code} onAdded={added} onClose={closeAdd} onMade={refetch} showToast={showToast} />}
    </div>
  );
}

export default memo(Friends);
