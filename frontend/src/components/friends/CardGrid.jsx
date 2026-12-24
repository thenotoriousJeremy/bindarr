import { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { cardDetails, cardKey, cardName, showable } from '../../utils/friendsView';
import CardImageZoom from '../CardImageZoom';
import WishlistHeart from '../WishlistHeart';
import { Picture } from './parts';

// Somebody's cards: a tap enlarges one, a friend's can go on the wishlist, and with `onPick`
// each can be chosen for a trade (`picked` is a Set of cardKey).
export default function CardGrid({ cards, mine = false, picked, onPick, showToast }) {
  const { t } = useT();
  const [enlarged, setEnlarged] = useState(null);
  return (
    <>
      <div className="friend-dialog-cards">
        {showable(cards).map((card, i) => {
          const on = !!picked?.has(cardKey(card));
          return (
            <div key={i} className={`friend-dialog-card${card.wanted ? ' is-wanted' : ''}${on ? ' is-picked' : ''}`}>
              <div className="friend-dialog-picture">
                <button type="button" onClick={() => setEnlarged(card)} title={t('inspector.fullScreen')} aria-label={`${cardName(card)}: ${t('inspector.fullScreen')}`}>
                  <Picture card={card} />
                </button>
                {!mine && <WishlistHeart card={{ id: card.id, name: cardName(card) }} showToast={showToast} />}
                {onPick && (
                  <button
                    type="button" className="friend-pick" aria-pressed={on} onClick={() => onPick(card)}
                    title={t('friends.trade.pick')} aria-label={`${t('friends.trade.pick')}: ${cardName(card)}`}
                  >
                    {on ? <Check size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
                  </button>
                )}
              </div>
              <div className="friend-dialog-name">{cardName(card)}</div>
              <div className="friend-dialog-details">{cardDetails(t, card)}</div>
              {card.trade && <div className="friend-for-trade">{t('friends.shelf.trade')}</div>}
            </div>
          );
        })}
      </div>
      {enlarged && <CardImageZoom card={{ ...enlarged, name: cardName(enlarged), image_url: enlarged.image }} onClose={() => setEnlarged(null)} />}
    </>
  );
}
