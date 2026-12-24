import { Heart } from 'lucide-react';
import { useT } from '../utils/i18n';
import { useWishlist } from '../utils/useWishlist';

// The heart on a card: on the default Wishlist or not, one tap to switch. The
// list is made on the first tap (utils/wishlist.js), so it works with no setup.
// Sits inside clickable card tiles, so its clicks and keys stop here and never
// open the card underneath. `variant` 'overlay' floats over a card image, in
// its top or bottom right `corner`; 'plain' stands beside other buttons; 'button' is a
// labelled .btn (the inspector).
export default function WishlistHeart({ card, showToast, variant = 'overlay', corner = 'top', size = 15 }) {
  const { t } = useT();
  const store = useWishlist();
  if (!card || !card.id) return null;
  const on = store.has(card.id);
  const name = card.name || '';

  const toggle = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (on) {
      const ok = await store.remove(card.id);
      if (showToast) showToast(ok ? t('wishlist.removed', { name }) : t('wishlist.errUpdate'), ok ? { onAction: () => store.add([card.id]) } : { error: true });
      return;
    }
    const { added, already, error } = await store.add([card.id]);
    if (!showToast) return;
    if (added || already) showToast(t('wishlist.added', { name }));
    else showToast(error || t('wishlist.errUpdate'), { error: true });
  };
  const label = t(on ? 'wishlist.removeOne' : 'wishlist.addOne');

  if (variant === 'button') {
    return (
      <button
        type="button"
        className={`btn ${on ? 'btn-primary' : 'btn-secondary'}`}
        onClick={toggle}
        aria-pressed={on}
        title={label}
        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
      >
        <Heart size={size} fill={on ? 'currentColor' : 'none'} />
        {t(on ? 'wishlist.onWishlist' : 'wishlist.defaultName')}
      </button>
    );
  }

  return (
    <button
      type="button"
      className={`${variant === 'plain' ? 'finder-tool wish-heart-plain' : `wish-heart${corner === 'bottom' ? ' wish-heart-bottom' : ''}`}${on ? ' on' : ''}`}
      onClick={toggle}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      aria-pressed={on}
      aria-label={label}
      title={label}
    >
      <Heart size={size} fill={on ? 'currentColor' : 'none'} />
    </button>
  );
}
