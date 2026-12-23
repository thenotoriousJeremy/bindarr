import { useSyncExternalStore } from 'react';
import { useT } from '../../utils/i18n';
import { fillParts } from '../../utils/translate';
import { cardName, momentText, sentenceOf, thumb, timeText } from '../../utils/friendsView';
import CardImage from '../CardImage';

// Small pieces the Friends page is built from.

// One clock for every "5 minutes ago" on the page, running while there is one.
const readers = new Set();
let ticking = null;
const everyMinute = (read) => {
  readers.add(read);
  ticking = ticking || setInterval(() => readers.forEach(fn => fn()), 30 * 1000);
  return () => {
    readers.delete(read);
    if (readers.size) return;
    clearInterval(ticking);
    ticking = null;
  };
};
const minute = () => Math.floor(Date.now() / 60000);

// How long ago, and exactly when on hover. It stays right while the page is open.
export function Ago({ at }) {
  const { locale } = useT();
  useSyncExternalStore(everyMinute, minute, minute);
  return <time dateTime={new Date(at).toISOString()} title={momentText(at, locale)}>{timeText(at, locale)}</time>;
}

// A person's initial in a ring, always the same colour for the same name.
const RINGS = ['red', 'blue', 'yellow', 'green'];
export function Avatar({ name }) {
  const letters = [...String(name || '?').trim()];
  const ring = RINGS[letters.reduce((n, letter) => (n * 31 + letter.codePointAt(0)) % 9973, 7) % RINGS.length];
  return (
    <span className="friend-avatar" style={{ borderColor: `var(--accent-${ring})` }} aria-hidden="true">
      {(letters[0] || '?').toUpperCase()}
    </span>
  );
}

// "Alex added 43 cards", the names in it in bold. `onName` makes the person's name a button.
export function Sentence({ post, onName }) {
  const { t } = useT();
  const { key, card } = sentenceOf(post);
  return fillParts(t(key, { count: post.count }), {
    name: onName ? <button key="name" type="button" className="friend-name" onClick={onName}>{post.name}</button> : <strong key="name">{post.name}</strong>,
    box: post.box && <strong key="box">{post.box.name}</strong>,
    card: card && <span key="card"><strong>{cardName(card)}</strong>{post.count > 1 && ` ×${post.count}`}</span>,
  });
}

// One card's picture, with how many of it. The box keeps a card's shape before the picture
// is there, so nothing moves when it arrives.
export function Picture({ card, large = false }) {
  return (
    <span className="friend-card">
      <CardImage card={card} src={(large ? card.image : thumb(card.image)) || null} alt={cardName(card)} loading="lazy" decoding="async" />
      {card.qty > 1 && <span className="friend-card-count">×{card.qty}</span>}
    </span>
  );
}
