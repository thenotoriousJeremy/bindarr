import { CircleAlert, CircleCheck, DoorOpen, ListChecks, MapPin, Pencil, Undo2 } from 'lucide-react';
import CardImage from '../CardImage';
import { useT } from '../../utils/i18n';
import { gameLabel } from '../../utils/games';
import { pageName } from '../../utils/cardOptions';
import { deckStatus, inOwnBox } from '../../utils/deckView';
import { useMoney } from './deckActions';

const STATUS_ICONS = { ready: CircleCheck, short: CircleAlert, unfinished: Pencil, rules: CircleAlert, out: DoorOpen };

// One deck of the overview: three of its cards, what it is and where it stands.
export default function DeckTile({ deck, showGame, onOpen, onReturn, onWant, busy }) {
  const { t } = useT();
  const money = useMoney();
  const status = deckStatus(deck);
  const Icon = STATUS_ICONS[status];
  const total = deck.total_cards || 0;
  const target = deck.target_size || 60;
  const value = money(deck.value);
  const short = money(deck.short_value);
  const about = [
    showGame && gameLabel(deck.game || 'pokemon', true),
    deck.format,
    total < target && status !== 'out' ? t('deck.soFar', { count: total, target }) : t('cards.nCards', { count: total }),
    total >= target && value,
  ].filter(Boolean).join(' · ');
  const statusText = status === 'short' ? [t('deck.status.short', { count: deck.short_count }), short].filter(Boolean).join(' · ')
    : status === 'out' && deck.checked_out_at
      ? t('deck.status.outSince', { date: new Date(deck.checked_out_at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) })
      : status && t(`deck.status.${status}`);
  const done = status === 'short' ? total - deck.short_count : status === 'unfinished' ? total : null;

  return (
    <li className="glass-panel deck-tile">
      <button type="button" className="deck-fan" onClick={() => onOpen(deck.id)} aria-label={deck.name} tabIndex={-1}>
        {(deck.pictures || []).map(card => <CardImage key={card.image_url} card={card} alt="" loading="lazy" />)}
      </button>
      <h3><button type="button" onClick={() => onOpen(deck.id)}>{deck.name}</button></h3>
      <p>{about}</p>
      {done != null && <span className="home-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (Math.max(0, done) / target) * 100)}%` }} /></span>}
      <div className="deck-tile-foot">
        {status && <span className={`deck-status deck-status--${status}`}><Icon size={16} aria-hidden="true" /> {statusText}</span>}
        {status === 'short' && (
          <button type="button" className="finder-link" onClick={() => onWant(deck.id)}>
            <ListChecks size={15} aria-hidden="true" /> {t('deck.wantThem')}
          </button>
        )}
        {status === 'out' && (
          <button type="button" className="finder-link" disabled={busy} onClick={() => onReturn(deck)}>
            <Undo2 size={15} aria-hidden="true" /> {t('deck.itsBack')}
          </button>
        )}
        {status === 'ready' && deck.place && (
          <span className="deck-place">
            <MapPin size={15} aria-hidden="true" /> {inOwnBox(deck) ? t('deck.inItsBox') : [deck.place.name, pageName(t, { ...deck.place.page, display_label: deck.place.row }, deck.place.type)].filter(Boolean).join(', ')}
          </span>
        )}
      </div>
    </li>
  );
}
