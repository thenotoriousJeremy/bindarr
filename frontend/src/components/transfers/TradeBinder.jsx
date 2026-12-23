import { useMemo } from 'react';
import { ArrowRight } from 'lucide-react';
import CardImage from '../CardImage';
import { totalPrices } from '../../utils/convertPrice';
import { gameOfCard } from '../../utils/games';
import { useCurrentGame } from '../../utils/currentGame';
import { priceText } from '../../utils/formatPrice';
import { useFx } from '../../utils/useFx';
import { useT } from '../../utils/i18n';
import { some } from '../../utils/tradeView';

const SHOWN = 5;

// The copies marked "For trade", of the game the app is in: how many, what they come to,
// the best few, and who sees them.
export default function TradeBinder({ cards, loading, users, onOpen }) {
  const { t } = useT();
  const { fx, currency } = useFx();
  const game = useCurrentGame();
  const marked = useMemo(() => cards.filter(card => card.is_trade && (!game || gameOfCard(card) === game)), [cards, game]);
  const best = useMemo(() => [...marked].sort((a, b) => (b.price_trend || 0) - (a.price_trend || 0)).slice(0, SHOWN), [marked]);
  if (loading) return null;
  const count = marked.reduce((n, card) => n + (Number(card.quantity) || 1), 0);
  const worth = totalPrices(marked.map(card => ({ amount: (card.price_trend || 0) * (card.quantity || 1), currency: card.price_currency })), currency, fx);
  const seers = users.map(user => user.username);
  return (
    <section className="glass-panel home-panel">
      <header><h2>{t('trades.binder')}</h2></header>
      {!count ? <p className="home-note">{t('trades.binderEmpty')}</p> : (
        <>
          <p className="home-note">
            {worth.total > 0 ? t('trades.binderWorth', { count, worth: priceText(worth.total, worth.currency) }) : t('trades.binderCount', { count })}
            {seers.length > 0 && ` ${t('trades.canSee', { names: some(seers, t) })}`}
          </p>
          <div className="trades-best">{best.map(card => <CardImage key={card.entry_id} card={card} alt="" loading="lazy" />)}</div>
          <button type="button" className="finder-link" onClick={onOpen}>{t('trades.openBinder')} <ArrowRight size={15} aria-hidden="true" /></button>
        </>
      )}
    </section>
  );
}
