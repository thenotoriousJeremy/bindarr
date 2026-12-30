import { memo, useEffect, useState } from 'react';
import { ArrowLeftRight, Newspaper, SlidersHorizontal, UserMinus, UserPlus, Users } from 'lucide-react';
import { navigate, setTabParam, useTabParam } from '../../utils/router';
import { useApi } from '../../utils/useApi';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { ask } from '../../utils/ask';
import { useT } from '../../utils/i18n';
import { useStableCallback } from '../../utils/useStableCallback';
import { friendsStatus } from '../../utils/friendsStatus';
import { useFriendsStatus } from '../../utils/useFriendsStatus';
import { takeCode } from '../../utils/friendsView';
import LegalLinks from '../LegalLinks';
import AddFriendDialog from './AddFriendDialog';
import Feed from './Feed';
import FriendList from './FriendList';
import FriendPage from './FriendPage';
import FriendSettings from './FriendSettings';
import FriendsIntro from './FriendsIntro';
import PictureButtons from './PictureButtons';
import ProfilePage from './ProfilePage';
import TradeDialog from './TradeDialog';
import Trades from './Trades';
import { Avatar } from './parts';
import './friends.css';

// The Friends page: what friends added to their collections, trades with them, who they are,
// and what one shares oneself. A friend's name opens a page of their own
// (FriendPage.jsx), and so do one's own name, at /friends/me, and that of somebody who is only
// followed (ProfilePage.jsx). How it works underneath is in docs/friends.md.
//
// One overview (GET /api/friends) feeds all of it, and the feed, the trades and a friend's
// page ask for the rest themselves. They are read again when there is news (utils/friendsStatus.js) and
// after anything done here.
const VIEWS = [['feed', Newspaper], ['trades', ArrowLeftRight], ['people', Users], ['settings', SlidersHorizontal]];

// Somebody just asked or called has answered within seconds, or cannot be reached. The
// server does not wait for that, so the page looks again a few times (seconds apart).
const LOOK_AGAIN = [1.5, 1.5, 2, 3, 4, 5];

function Friends({ active = true, user, onUpdate, showToast }) {
  const { t } = useT();
  const { news, unread, held, requests, reactions, trades } = useFriendsStatus();
  const { data, error, refetch, mutate } = useApi('/api/friends', undefined, { enabled: active, deps: [news] });
  // Which view is part of the address (/friends/trades), so Trades can lead to one.
  const view = useTabParam('friends') || 'feed';
  const setView = (key) => setTabParam('friends', key === 'feed' ? null : key);
  const [who, setWho] = useState('');         // whose posts the feed shows
  const [visiting, setVisiting] = useState(null);   // { friend, tab, box } of the friend whose page is open
  const [trading, setTrading] = useState(null);     // what TradeDialog is open with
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
      showToast(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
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
      showToast(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
      return false;
    }
  });

  const block = useStableCallback(async (friend) => await ask({ title: t('friends.askBlock', { name: friend.name }), text: t('friends.askBlockText'), yes: t('friends.block') })
    && act(() => sendJson(`/api/friends/people/${friend.id}/block`, 'POST'), 'friends.nowBlocked', { name: friend.name }));

  if (!data) {
    return error ? (
      <div className="friends-page">
        <p role="alert" className="friend-problem">
          {apiErrorText(t, error.body, 'friends.errLoad')} <button type="button" className="btn btn-secondary" onClick={refetch}>{t('common.retry')}</button>
        </p>
      </div>
    )
      // Inside the page's own box: a bare spinner would be turned into that box when the data
      // arrives, and React doing so moves it up the screen (a layout shift).
      : <div className="friends-page"><div className="spinner" aria-label={t('common.loading')} /></div>;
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
  // From the feed itself, where their posts are what there is to see next.
  const addedHere = (friend) => {
    added(friend);
    if (friend.status === 'friends') setView('feed');
  };
  const friendOf = (id) => data.friends.find(friend => friend.id === id && friend.status === 'friends');
  const visited = visiting && friendOf(visiting.friend);
  const followed = data.follow?.following && visiting?.friend === data.follow.following ? data.follow : null;
  const away = visited || followed;   // on somebody's page, so in none of the views
  const visit = (where) => {
    if (where.friend === 'me') show('me');
    else if (friendOf(where.friend) || where.friend === data.follow?.following) setVisiting(where);
  };
  const trade = (friend, want) => setTrading({ friend, want });
  // Their request the other way round, to change and send back.
  const counter = ({ id, friend, name, want, give }) => setTrading({ friend: { id: friend, name }, want, give, insteadOf: id });
  const show = (key) => { setView(key); setVisiting(null); };
  const feed = { data, act, onBlock: block, onAdded: addedHere, onVisit: visit, onTrade: trade };
  // How much is waiting in a view that is not open.
  const waiting = { feed: view === 'feed' ? 0 : unread + held + reactions, trades: view === 'trades' ? 0 : trades, people: requests, settings: 0 };

  const turnOff = async () => {
    if (!await save({ enabled: false })) return;
    navigate('/');   // there is no such page any more
    showToast(t('friends.turnedOff'), { onAction: () => save({ closed: false }), duration: 10000 });
  };

  return (
    <div className="friends-page">
      {/* On without having been turned on (backend/src/friends/members.js), or from before there
          were terms to agree to. Until they do, nothing of theirs is posted. */}
      {(data.profile.terms === false || (data.profile.terms === undefined && data.profile.by_server)) && (
        <div className="friend-notice" role="status">
          <p>{t(data.profile.by_server ? 'friends.byServer' : 'friends.termsAsk', { name: data.profile.name })} <LegalLinks /></p>
          <div className="friend-buttons">
            <button type="button" className="btn btn-primary" onClick={() => save({ enabled: true, terms: true })}>{t('friends.agreeButton')}</button>
            <button type="button" className="btn btn-secondary" onClick={turnOff}>{t('friends.turnOff')}</button>
          </div>
        </div>
      )}

      <div className="friends-bar">
        <div className="sub-nav-tabs" role="group" aria-label={t('nav.friends')}>
          {VIEWS.map(([key, Icon]) => (
            <button key={key} type="button" aria-pressed={!away && view === key} className={`sub-nav-tab${!away && view === key ? ' active' : ''}`} onClick={() => show(key)}>
              <Icon size={18} aria-hidden="true" />
              <span>{t(`friends.view.${key}`)}</span>
              {waiting[key] > 0 && <span className="tab-count-badge has-unsorted">{waiting[key]}</span>}
            </button>
          ))}
        </div>
        <button type="button" className="friend-avatar-link" aria-pressed={!away && view === 'me'} aria-label={t('friends.profile')} title={t('friends.profile')} onClick={() => show('me')}>
          <Avatar name={data.profile.name} picture={data.profile.picture} />
        </button>
        <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
          <UserPlus size={18} aria-hidden="true" /> <span>{t('friends.add')}</span>
        </button>
      </div>

      {data.friends.some(friend => friend.problem === 'elsewhere') && (
        <div className="friend-notice" role="status">
          <p>{t('friends.elsewhere')}</p>
          <button
            type="button" className="btn btn-secondary"
            onClick={async () => await ask({ title: t('friends.askTakeOver'), text: t('friends.askTakeOverText'), yes: t('friends.takeOver'), safe: true }) && act(() => sendJson('/api/friends/take-over', 'POST'), 'friends.tookOver')}
          >
            {t('friends.takeOver')}
          </button>
        </div>
      )}

      {visited && (
        <FriendPage
          key={`${visiting.friend} ${visiting.box || ''}`} friend={visited} start={visiting} active={active} feed={feed}
          onClose={() => setVisiting(null)} onTrade={trade} showToast={showToast}
        />
      )}
      {followed && (
        <ProfilePage name={followed.name} picture={followed.picture} who={followed.following} active={active} feed={feed} onClose={() => setVisiting(null)} showToast={showToast}>
          <button type="button" className="btn btn-secondary" onClick={() => act(() => sendJson('/api/friends/follow', 'DELETE'), 'friends.follow.ended', { name: followed.name })}>
            <UserMinus size={16} aria-hidden="true" /> {t('friends.follow.stop')}
          </button>
        </ProfilePage>
      )}
      {!away && view === 'me' && (
        <ProfilePage name={data.profile.name} picture={data.profile.picture} who="mine" active={active} feed={feed} onClose={() => show('feed')} showToast={showToast}>
          <PictureButtons picture={data.profile.picture} act={act} showToast={showToast} />
        </ProfilePage>
      )}
      {!away && view === 'feed' && <Feed {...feed} active={active} who={who} onWho={setWho} showToast={showToast} />}
      {!away && view === 'trades' && (
        <Trades active={active} act={act} onBlock={block} onVisit={visit} onCounter={counter} onUpdate={onUpdate} showToast={showToast} />
      )}
      {!away && view === 'people' && (
        <FriendList
          data={data} active={active} refetch={refetch} act={act} onBlock={block} onVisit={visit} onTrade={trade} onAdd={() => setAdding(true)} onAdded={added} showToast={showToast}
          onCalled={(friend) => setLooking({ id: friend.id, asked: false, last: friend.last || 0, step: 0 })}
        />
      )}
      {!away && view === 'settings' && <FriendSettings data={data} onSave={save} onTurnOff={turnOff} act={act} showToast={showToast} />}

      {trading && (
        <TradeDialog
          {...trading} onClose={() => setTrading(null)} showToast={showToast}
          onSent={() => { setTrading(null); show('trades'); refetch(); }}
        />
      )}

      {(adding || code) && <AddFriendDialog data={data} code={code} onAdded={added} onClose={closeAdd} onMade={refetch} showToast={showToast} />}
    </div>
  );
}

export default memo(Friends);
