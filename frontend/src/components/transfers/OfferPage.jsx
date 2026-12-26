import { AlertTriangle, ArrowLeft, Check, RefreshCw } from 'lucide-react';
import { cardLocationLabel, costText, deckWarningText, isOneSidedTrade, otherParty, timestampText, transferRole } from '../../utils/transferView';
import { sidesOf, weigh } from '../../utils/tradeView';
import { useFx } from '../../utils/useFx';
import { useT } from '../../utils/i18n';
import { navigateUp } from '../../utils/router';
import { Balance, TradeLine, TradeSide } from './parts';

// One open offer: what you would give, what you would get, and the answer. Rejecting one
// sent to you and taking back your own stay possible with trading off (utils/tradeAccess),
// accepting and answering with another do not.
export default function OfferPage({ offer, loading, me, access, busy, onRespond, onCounter, locateCard, onShowDetails }) {
  const { t, locale } = useT();
  const { fx, currency } = useFx();
  const back = <button type="button" className="finder-link sets-back" onClick={() => navigateUp('/trades')}><ArrowLeft size={16} aria-hidden="true" /> {t('nav.trades')}</button>;
  if (!offer) return <>{back}{loading ? <div className="spinner" aria-label={t('common.loading')} /> : <p className="glass-panel home-panel" role="status">{t('trades.offerGone')}</p>}</>;

  const incoming = transferRole(offer, me) === 'incoming';
  const party = otherParty(offer, me);
  const name = party.name || t('transfer.unknownUser');
  const gift = offer.transfer_type === 'gift';
  const sides = sidesOf(offer, me);
  const sum = weigh(sides, currency, fx);
  const oneSided = isOneSidedTrade(offer, me);
  // Nobody is left to trade with once their account is gone; saying no clears it away.
  const canAnswer = incoming && access.canTrade && party.id != null;
  const mine = (item) => {
    const place = locateCard(item);
    const paid = costText(item.purchase_cost, locale);
    return [place && cardLocationLabel(place, t), paid && t('compartment.paid', { price: paid })];
  };
  const lines = (items, more = () => []) => (items.length
    ? <ul>{items.map(item => <TradeLine key={item.id} item={item} more={more(item)} onOpen={() => onShowDetails({ type: item.item_type, ...item.item_snapshot })} />)}</ul>
    : <p className="home-note">{t('trades.nothing')}</p>);

  return (
    <>
      {back}
      <div className="cards-head">
        <div className="cards-title">
          <h2>{t(incoming ? gift ? 'trades.giftFrom' : 'trades.offerFrom' : gift ? 'trades.giftTo' : 'trades.offerTo', { name })}</h2>
          <p>{t('trades.sent', { date: timestampText(offer.created_at, locale) })}</p>
        </div>
      </div>
      <div className="trade-sides">
        {!(gift && incoming) && <TradeSide title={t('trades.give')} side={sum.give}>{lines(sides.give, mine)}</TradeSide>}
        {!(gift && !incoming) && <TradeSide title={t('trades.get')} side={sum.get}>{lines(sides.get)}</TradeSide>}
      </div>
      <div className="glass-panel trade-foot">
        {!gift && !oneSided && <Balance sum={sum} name={name} />}
        {offer.message && <blockquote><b>{incoming ? name : t('trades.you')}:</b> {offer.message}</blockquote>}
        {offer.deck_warnings?.map((warning, i) => (
          <p key={`${warning.card_id}-${i}`} className="trade-warn"><AlertTriangle size={16} aria-hidden="true" /> {deckWarningText(t, warning)}</p>
        ))}
        {incoming && !access.canTrade && <p role="note">{t('transfer.answerNeedsTrading')}</p>}
        {canAnswer && oneSided && <p role="note">{t('trades.needsReturn', { name })}</p>}
        <div className="trade-acts">
          {canAnswer && !oneSided && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onRespond(offer, 'accept')}><Check size={16} aria-hidden="true" /> {t('friends.accept')}</button>}
          {canAnswer && !gift && <button type="button" className={`btn ${oneSided ? 'btn-primary' : 'btn-secondary'}`} disabled={busy} onClick={() => onCounter(offer)}><RefreshCw size={16} aria-hidden="true" /> {t('trades.counter')}</button>}
          {incoming && access.canDecline && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => onRespond(offer, 'reject')}>{t('friends.decline')}</button>}
          {!incoming && access.canDecline && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => onRespond(offer, 'cancel')}>{t('trades.takeBack')}</button>}
        </div>
      </div>
    </>
  );
}
