import { useState } from 'react';
import { Box, Clock, Heart, UserPlus } from 'lucide-react';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { ask } from '../../utils/ask';
import { useT } from '../../utils/i18n';
import { useStableHandlers } from '../../utils/useStableCallback';
import { useFriendsStatus } from '../../utils/useFriendsStatus';
import { changePost, clockText, dropPost } from '../../utils/friendsView';
import NewReactions from './NewReactions';
import Post, { PostCards } from './Post';
import PostDialog from './PostDialog';
import ReportDialog from './ReportDialog';
import ShareDialog from './ShareDialog';
import { Sentence } from './parts';
import { useFeed } from './useFeed';

// Something of one's own that no friend has been sent: the sitting still going on, which
// posts itself when it is over, or a post that needs its owner's OK first.
function Waiting({ waiting, act, onOpen }) {
  const { t, locale } = useT();
  const post = { ...waiting, mine: true };
  const held = post.state === 'held';
  const why = held ? t('friends.held')
    : post.asks > 0 ? t('friends.asks', { count: post.asks })
      : t('friends.postsAt', { time: clockText(post.posts_at, locale) });
  const send = () => act(() => (held ? sendJson(`/api/friends/posts/${post.id}/approve`, 'POST') : sendJson('/api/friends/draft/post', 'POST')), 'friends.posted');
  const drop = async () => {
    if (held && !await ask({ title: t('friends.askDrop'), text: t('friends.askDropText'), yes: t('friends.dontPost') })) return;
    act(() => sendJson(held ? `/api/friends/posts/${post.id}` : '/api/friends/draft', 'DELETE'), 'friends.dropped');
  };
  return (
    <article className="friend-post is-waiting">
      <div><Sentence post={post} /></div>
      <div className="friend-post-when"><Clock size={13} aria-hidden="true" /> {why}</div>
      <PostCards post={post} onOpen={held ? onOpen : undefined} />
      <div className="friend-buttons">
        <button type="button" className="btn btn-primary" onClick={send}>{t(held ? 'friends.postIt' : 'friends.postNow')}</button>
        <button type="button" className="btn btn-secondary" onClick={drop}>{t('friends.dontPost')}</button>
      </div>
    </article>
  );
}

// Why there is nothing to see, which depends on what was asked for.
function nothing({ who, wanted, friends }) {
  if (wanted) return 'friends.noMatches';
  if (who === 'mine') return 'friends.noneMine';
  if (who) return 'friends.noneOfTheirs';
  return friends.length ? 'friends.nonePosted' : 'friends.noFriends';
}

// The feed: what is waiting to be posted, then everybody's posts, newest first.
//
//   data   the page's overview (GET /api/friends), for the friends' names and what waits
//   who    whose posts: '' for everybody's, 'mine', or a friend's id
//   only   nothing but one friend's posts: on that friend's own page (FriendPage)
//   act    does something and reads the overview again (Friends.jsx)
export default function Feed({ data, active, who, onWho, only = false, act, onBlock, onAdd, onVisit, onTrade, showToast }) {
  const { t } = useT();
  const { news } = useFriendsStatus();
  const [onlyWanted, setOnlyWanted] = useState(false);
  const [opened, setOpened] = useState(null);
  const [reporting, setReporting] = useState(null);
  const [sharing, setSharing] = useState(false);
  const friends = data.friends.filter(friend => friend.status === 'friends');
  const friend = friends.some(f => f.id === who) ? who : null;
  // Without a friend the filters are not there, so neither is on.
  const mine = who === 'mine' && friends.length > 0;
  const wanted = onlyWanted && !mine && friends.length > 0;
  const { feed, error, refetch, loadOlder, loadingOlder, optimistic } = useFeed({
    filter: mine ? 'mine' : wanted ? 'matches' : 'all', friend, active, news,
  });

  const failed = (err) => showToast(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
  // Shown at once, and put back if the server refuses.
  const change = (edit, request) => optimistic(edit, request).catch(failed);
  const on = useStableHandlers({
    open: setOpened,
    report: setReporting,
    visit: only ? undefined : (post) => onVisit({ friend: post.friend }),
    trade: (post) => onTrade({ id: post.friend, name: post.name }, []),
    react: (post, reaction) => change(
      now => changePost(now, post.id, { reaction }), () => sendJson(`/api/friends/posts/${post.id}/reaction`, 'PUT', { reaction })
    ),
    hide: (post) => change(now => dropPost(now, post.id), () => sendJson(`/api/friends/posts/${post.id}/hide`, 'POST'))
      .then(() => showToast(t('friends.hidden'))),
    remove: async (post) => await ask({ title: t('friends.askDelete'), text: t('friends.askDeleteText'), yes: t('friends.askDeleteYes') })
      && change(now => dropPost(now, post.id), () => sendJson(`/api/friends/posts/${post.id}`, 'DELETE')),
    mute: async (post) => {
      if (await act(() => sendJson(`/api/friends/people/${post.friend}`, 'PUT', { muted: true }), 'friends.nowMuted', { name: post.name })) refetch();
    },
  });
  const actAndRead = async (...what) => { if (await act(...what)) refetch(); };

  const posts = feed?.posts || [];
  return (
    <>
      {!only && data.waiting.map(post => <Waiting key={post.id} waiting={post} act={actAndRead} onOpen={setOpened} />)}

      {friends.length > 0 && !only && (
        <div className="friend-filters">
          <select className="select-control" value={mine ? 'mine' : friend || ''} aria-label={t('friends.whose')}
            onChange={(e) => onWho(e.target.value === 'mine' ? 'mine' : Number(e.target.value) || '')}>
            <option value="">{t('friends.everyone')}</option>
            <option value="mine">{t('friends.mine')}</option>
            {friends.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          {!mine && (
            <button type="button" className={`btn ${wanted ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={wanted} onClick={() => setOnlyWanted(!onlyWanted)}>
              <Heart size={15} fill={wanted ? 'currentColor' : 'none'} aria-hidden="true" /> {t('friends.onlyWanted')}
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => setSharing(true)}><Box size={15} aria-hidden="true" /> {t('friends.share.button')}</button>
        </div>
      )}

      {!feed && !error && <div className="spinner" aria-label={t('common.loading')} />}
      {error && (
        <p role="alert" className="friend-problem">
          {apiErrorText(t, error.body, 'friends.errLoad')} <button type="button" className="btn btn-secondary" onClick={refetch}>{t('friends.retry')}</button>
        </p>
      )}
      {feed && posts.length === 0 && (
        <div className="friend-empty">
          <p>{t(nothing({ who: mine ? 'mine' : friend, wanted, friends }))}</p>
          {!friends.length && <button type="button" className="btn btn-primary" onClick={onAdd}><UserPlus size={16} aria-hidden="true" /> {t('friends.add')}</button>}
        </div>
      )}
      {feed?.reacted?.length > 0 && <NewReactions posts={feed.reacted} onOpen={setOpened} />}
      {posts.map(post => <Post key={post.id} post={post} self={data.profile.name} on={on} />)}
      {feed?.next && (
        <button type="button" className="btn btn-secondary friend-older" disabled={loadingOlder} onClick={() => loadOlder().catch(failed)}>
          {t(loadingOlder ? 'common.loading' : 'transfer.loadMore')}
        </button>
      )}

      {opened && (
        <PostDialog
          post={opened} onClose={() => setOpened(null)} showToast={showToast}
          onTrade={(post, cards) => { setOpened(null); onTrade({ id: post.friend, name: post.name }, cards); }}
          onOpenBox={(post, box) => { setOpened(null); onVisit({ friend: post.friend, tab: 'storage', box }); }}
        />
      )}
      {sharing && <ShareDialog onClose={() => setSharing(false)} onShared={refetch} showToast={showToast} />}
      {reporting && (
        <ReportDialog
          post={reporting} onClose={() => setReporting(null)} showToast={showToast} onReported={() => refetch()}
          onBlock={async (post) => { if (await onBlock({ id: post.friend, name: post.name })) refetch(); }}
        />
      )}
    </>
  );
}
