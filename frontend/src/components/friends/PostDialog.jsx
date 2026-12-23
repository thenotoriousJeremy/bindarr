import { useId, useState } from 'react';
import { X } from 'lucide-react';
import { useApi } from '../../utils/useApi';
import { apiErrorText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';
import { cardDetails, cardName, momentText, showable } from '../../utils/friendsView';
import CardImageZoom from '../CardImageZoom';
import Modal from '../Modal';
import WishlistHeart from '../WishlistHeart';
import { Reacted } from './Post';
import { Picture, Sentence } from './parts';

// Every card of a post, the ones on the reader's wishlist first. The feed has only the best
// few, so the rest is asked for here, and those few are shown until it comes.
//
// The one place that acts on a card: a tap enlarges it, and a friend's card can go on the
// wishlist.
export default function PostDialog({ post, onClose, showToast }) {
  const { t, locale } = useT();
  const title = useId();
  const { data, error } = useApi(`/api/friends/posts/${post.id}`);
  const [enlarged, setEnlarged] = useState(null);
  const cards = showable((data || post).cards);
  const wanted = cards.filter(card => card.wanted);
  const rest = data ? post.distinct - data.cards.length : 0;   // more than a post can list

  return (
    <>
      <Modal onClose={onClose} labelledBy={title} className="glass-panel friend-dialog">
        <header className="friend-dialog-head">
          <div>
            <h3 id={title}><Sentence post={post} /></h3>
            <p>{momentText(post.at, locale)}</p>
          </div>
          <button type="button" className="btn btn-secondary btn-icon-only" onClick={onClose} aria-label={t('common.close')}><X size={16} /></button>
        </header>
        <div className="friend-dialog-cards">
          {[...wanted, ...cards.filter(card => !card.wanted)].map((card, i) => (
            <div key={i} className={`friend-dialog-card${card.wanted ? ' is-wanted' : ''}`}>
              <div className="friend-dialog-picture">
                <button type="button" onClick={() => setEnlarged(card)} title={t('inspector.zoomHint')} aria-label={`${cardName(card)}: ${t('inspector.zoomHint')}`}>
                  <Picture card={card} />
                </button>
                {!post.mine && <WishlistHeart card={{ id: card.id, name: cardName(card) }} showToast={showToast} />}
              </div>
              <div className="friend-dialog-name">{cardName(card)}</div>
              <div className="friend-dialog-details">{cardDetails(t, card)}</div>
            </div>
          ))}
        </div>
        {!data && !error && <div className="spinner" aria-label={t('common.loading')} />}
        {error && <p role="alert" className="friend-problem">{apiErrorText(t, error.body, 'friends.errLoad')}</p>}
        {rest > 0 && <p className="friend-hint">{t('friends.notListed', { count: rest })}</p>}
        {data?.reactions.length > 0 && <Reacted reactions={data.reactions} />}
      </Modal>
      {enlarged && <CardImageZoom card={{ ...enlarged, image_url: enlarged.image }} onClose={() => setEnlarged(null)} />}
    </>
  );
}
