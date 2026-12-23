import { useEffect, useRef, useState } from 'react';
import { useApi } from '../../utils/useApi';
import { fetchJson, sendJson } from '../../utils/request';
import { friendsStatus } from '../../utils/friendsStatus';
import { freshFeed, olderFeed } from '../../utils/friendsView';
import { isOffline } from '../../utils/offline';

// One view of the feed (GET /api/friends/feed): everything, the wishlist matches, one's own
// posts, or one friend's. Its first page is read again when the view is shown or there is
// news, and pages of older posts already on the screen stay below it.
//
// Reading the whole feed is what makes posts, and reactions to one's own, "seen": the server
// is told the newest of each this page was made with, once, and answers with the new number
// for the tab.
export function useFeed({ filter, friend, active, news }) {
  const key = `/api/friends/feed?filter=${filter}${friend ? `&friend=${friend}` : ''}`;
  const latest = useRef(null);
  const { data, error, refetch, mutate, optimistic } = useApi(key, async ({ signal }) => {
    const { data: page } = await fetchJson(key, { signal });
    return { key, ...freshFeed(latest.current?.key === key ? latest.current : null, page) };
  }, { enabled: active, deps: [news] });
  latest.current = data;
  // The view before this one stays in `data` until the new one is here.
  const feed = data?.key === key ? data : null;

  const seen = useRef([0, 0]);
  const post = feed?.newest || 0;
  const reaction = feed?.newest_reaction || 0;
  useEffect(() => {
    const [posts, reactions] = seen.current;
    if (!active || (post <= posts && reaction <= reactions) || isOffline()) return;
    seen.current = [Math.max(post, posts), Math.max(reaction, reactions)];
    sendJson('/api/friends/seen', 'POST', { up_to: post, reacted_to: reaction })
      .then(({ data: summary }) => friendsStatus.set(summary))
      .catch(() => { seen.current = [0, 0]; });   // the next page asks again
  }, [active, post, reaction]);

  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadOlder = async () => {
    const { next } = feed;
    setLoadingOlder(true);
    try {
      const { data: page } = await fetchJson(`${key}&before=${next}`);
      mutate(now => (now?.key === key && now.next === next ? olderFeed(now, page) : now));
    } finally {
      setLoadingOlder(false);
    }
  };

  return { feed, error, refetch, loadOlder, loadingOlder, optimistic };
}
