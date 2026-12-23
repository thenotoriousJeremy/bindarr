import { useEffect, useRef, useState } from 'react';
import { useT } from '../../utils/i18n';

const AHEAD = '800px';   // so that the next page is there before its place is reached

// The end of what is loaded: older posts are fetched as it comes near the screen. It is a
// button too, for a browser that cannot tell, for a keyboard, and for trying again: after a
// failure nothing is fetched until it is pressed.
//
// `next` changes with every page. The end can still be on the screen after one, when its
// posts were folded into groups above, so it is watched anew each time.
export default function Older({ next, loading, load, onError }) {
  const { t } = useT();
  const end = useRef(null);
  const [failed, setFailed] = useState(false);
  const fetchMore = useRef(null);
  fetchMore.current = async () => {
    if (loading) return;
    setFailed(false);
    try { await load(); } catch (err) { setFailed(true); onError(err); }
  };

  useEffect(() => {
    if (failed || typeof IntersectionObserver === 'undefined') return undefined;
    const watch = new IntersectionObserver(
      (entries) => { if (entries.some(entry => entry.isIntersecting)) fetchMore.current(); }, { rootMargin: AHEAD }
    );
    watch.observe(end.current);
    return () => watch.disconnect();
  }, [next, failed]);

  return (
    <button ref={end} type="button" className="btn btn-secondary friend-older" disabled={loading} onClick={() => fetchMore.current()}>
      {t(loading ? 'common.loading' : 'transfer.loadMore')}
    </button>
  );
}
