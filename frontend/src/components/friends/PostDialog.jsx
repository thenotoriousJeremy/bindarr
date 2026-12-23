import { useId } from 'react';
import { ArrowLeftRight, X } from 'lucide-react';
import { useApi } from '../../utils/useApi';
import { apiErrorText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';
import { momentText } from '../../utils/friendsView';
import Modal from '../Modal';
import CardGrid from './CardGrid';
import FriendBox from './FriendBox';
import { Reacted } from './Post';
import { Sentence } from './parts';
import { usePicks } from './usePicks';

// Every card of a post, the ones on the reader's wishlist first. The feed has only the best
// few, so the rest is asked for here, and those few are shown until it comes.
//
// The one place that acts on a card: a tap enlarges it, and a friend's card can go on the
// wishlist or be asked for in a trade. A container is shown as it is laid out, and `onOpenBox`
// goes to it as it is now.
export default function PostDialog({ post, onTrade, onOpenBox, onClose, showToast }) {
  const { t, locale } = useT();
  const title = useId();
  const { data, error } = useApi(`/api/friends/posts/${post.id}`);
  const { picks, keys, toggle } = usePicks();
  const { cards } = data || post;
  const wanted = cards.filter(card => card.wanted);
  const rest = data ? post.distinct - data.cards.length : 0;   // more than a post can list

  const grid = post.mine ? { mine: true, showToast } : post.followed ? { showToast } : { picked: keys, onPick: toggle, showToast };
  return (
    <Modal onClose={onClose} labelledBy={title} className="glass-panel friend-dialog">
      <header className="friend-dialog-head">
        <div>
          <h3 id={title}><Sentence post={post} /></h3>
          <p>{momentText(post.at, locale)}</p>
        </div>
        <button type="button" className="btn btn-secondary btn-icon-only" onClick={onClose} aria-label={t('common.close')}><X size={16} /></button>
      </header>
      {post.note && <p className="friend-post-note">{post.note}</p>}
      {data?.box ? <FriendBox box={data.box} cards={data.cards} {...grid} />
        : <CardGrid cards={[...wanted, ...cards.filter(card => !card.wanted)]} {...grid} />}
      {!data && !error && <div className="spinner" aria-label={t('common.loading')} />}
      {error && <p role="alert" className="friend-problem">{apiErrorText(t, error.body, 'friends.errLoad')}</p>}
      {rest > 0 && <p className="friend-hint">{t('friends.notListed', { count: rest })}</p>}
      {data?.reactions.length > 0 && <Reacted reactions={data.reactions} />}
      {!post.mine && (picks.length > 0 || data?.box?.id) && (
        <div className="friend-buttons friend-dialog-foot">
          {picks.length > 0 && (
            <button type="button" className="btn btn-primary" onClick={() => onTrade(post, picks)}>
              <ArrowLeftRight size={16} aria-hidden="true" /> {t('friends.trade.askFor', { count: picks.length })}
            </button>
          )}
          {data?.box?.id && onOpenBox && <button type="button" className="btn btn-secondary" onClick={() => onOpenBox(post, data.box.id)}>{t('friends.openBox')}</button>}
        </div>
      )}
    </Modal>
  );
}
