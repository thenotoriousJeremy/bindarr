import { ArrowLeftRight, ArrowRight, ChevronRight, Users } from 'lucide-react';
import { apiErrorText } from '../../utils/apiError';
import { isOneSidedTrade, calendarDateText, otherParty } from '../../utils/transferView';
import { namesOf, openTrades, sidesOf, some, weigh } from '../../utils/tradeView';
import { parseSqliteUtc } from '../../utils/undo';
import { priceText } from '../../utils/formatPrice';
import { shortDay } from '../../utils/valueTimeline';
import { useFx } from '../../utils/useFx';
import { usePhone } from '../../utils/useMediaQuery';
import { useFriendsStatus } from '../../utils/useFriendsStatus';
import { useT } from '../../utils/i18n';
import { navigate } from '../../utils/router';
import { routePath } from '../../utils/routes';
import { Face, Pictures } from './parts';
import People from './People';
import TradeBinder from './TradeBinder';

const dayOf = (ts, locale) => { const date = parseSqliteUtc(ts); return date ? shortDay(date, locale) : ''; };

// What an offer says in a line, and what stands under it.
function offerSays({ offer, sides, sum, incoming, name, me, t, locale }) {
  const [mine, theirs] = [some(namesOf(sides.give, t), t), some(namesOf(sides.get, t), t)];
  const sent = t('trades.sent', { date: dayOf(offer.created_at, locale) });
  const gift = offer.transfer_type === 'gift';
  if (!incoming) {
    const forWhat = theirs && t('trades.for', { what: theirs });
    return offer.response_to_transfer_id != null
      ? { title: t('trades.hasCounter', { name }), about: [t('trades.yourFor', { mine, theirs }), sent] }
      : { title: t(gift ? 'trades.giftFor' : 'trades.youOffered', { name, what: mine }), about: [forWhat, sent] };
  }
  if (gift) return { title: t('trades.givesYou', { name, what: theirs }), about: [sent] };
  if (isOneSidedTrade(offer, me)) return { title: t('trades.offersYou', { name, what: theirs }), about: [t('trades.wantsBack')] };
  const { ahead, currency } = sum;
  const worth = ahead == null ? null : ahead === 0 ? t('trades.even')
    : t(ahead > 0 ? 'trades.yourFavor' : 'trades.themAhead', { amount: priceText(Math.abs(ahead), currency) });
  return { title: t('trades.wants', { name, what: mine }), about: [t('trades.for', { what: theirs }), worth] };
}

// A row: who, what it is about, both sides in pictures, and what to do about it. On a
// phone the row itself opens it, when there is something to open.
function Row({ name, title, about, sides, open, act }) {
  const phone = usePhone();
  const words = <><b>{title}</b><small>{about.filter(Boolean).join(' · ')}</small></>;
  const says = (
    <>
      <Face name={name} />
      {/* With its button taken by what to do about it, the words open it. */}
      {act && open && !phone ? <button type="button" className="trade-says" onClick={open.go}>{words}</button> : <span className="trade-says">{words}</span>}
      {sides && !phone && <span className="trade-swap"><Pictures items={sides.give} />{sides.get.length > 0 && sides.give.length > 0 && <ArrowLeftRight size={16} aria-hidden="true" />}<Pictures items={sides.get} /></span>}
    </>
  );
  if (phone && open) return <button type="button" className="home-row trade-row" onClick={open.go}>{says}<ChevronRight size={18} aria-hidden="true" /></button>;
  const does = act || open;
  return (
    <div className="home-row trade-row">
      {says}
      {does && <button type="button" className={act ? 'finder-link' : 'finder-chip'} disabled={does.busy} onClick={does.go}>{does.label}</button>}
    </div>
  );
}

// The Trades page as it opens: what waits for you, what waits for them, the cards you would
// trade, and who with. `on` is what TradesPage lets a row do.
export default function OpenTrades({ data, pending, me, access, busy, on }) {
  const { t, locale } = useT();
  const { fx, currency } = useFx();
  const friends = useFriendsStatus();
  const { transfers, historical } = data;
  const failed = [transfers, historical].find(list => list.error && !list.loaded);
  const waiting = access.members && !failed && !(transfers.loaded && historical.loaded);
  const open = openTrades(pending, historical.items, me);
  const news = friends.on ? friends.trades : 0;

  const offerRow = (offer, incoming) => {
    const sides = sidesOf(offer, me);
    const name = otherParty(offer, me).name || t('transfer.unknownUser');
    const { title, about } = offerSays({ offer, sides, sum: weigh(sides, currency, fx), incoming, name, me, t, locale });
    return (
      <Row key={`offer-${offer.id}`} name={name} title={title} about={about} sides={sides} open={{ label: t('common.view'), go: () => on.look(offer.id) }}
        act={!incoming && { label: t('trades.takeBack'), busy, go: () => on.respond(offer, 'cancel') }} />
    );
  };
  // A trade written down by one of the two, which the other says yes or no to.
  const pastRow = (trade, incoming) => {
    const name = otherParty(trade, me, 'creator', 'recipient').name || t('transfer.unknownUser');
    const date = calendarDateText(trade.completed_at, locale);
    const gone = otherParty(trade, me, 'creator', 'recipient').id == null;
    const act = !incoming ? { label: t('common.cancel'), go: () => on.cancelPast(trade) }
      : access.canTrade && !gone ? null
        : { label: t('friends.decline'), go: () => on.declinePast(trade) };
    return (
      <Row key={`past-${trade.id}`} name={name} title={t(incoming ? 'trades.wroteDown' : 'trades.toConfirm', { name })} sides={sidesOf(trade, me)}
        about={[t('historical.completedOn', { date }), incoming && !access.canTrade && t('historical.confirmNeedsTrading')]}
        open={act ? null : { label: t('common.view'), go: () => on.reviewPast(trade) }} act={act && { ...act, busy }} />
    );
  };
  const row = (incoming) => ({ kind, item }) => (kind === 'offer' ? offerRow(item, incoming) : pastRow(item, incoming));

  return (
    <div className="home-columns trades-columns">
      <div>
        {failed && <p role="alert" className="glass-panel home-panel">{apiErrorText(t, failed.error.body, 'transfer.errLoad')}</p>}
        {waiting && <div key="wait" className="spinner" aria-label={t('common.loading')} />}
        {!failed && !waiting && (
          <>
            {(access.members || news > 0) && (
              <section className="glass-panel home-panel">
                <header><h2>{t('trades.forYou')}</h2></header>
                {news > 0 && (
                  <div className="home-row trade-row">
                    <span className="home-icon"><Users size={20} aria-hidden="true" /></span>
                    <span className="trade-says"><b>{t('trades.friendsNews', { count: news })}</b></span>
                    <button type="button" className="finder-chip" onClick={() => navigate(routePath('friends', 'trades'))}>{t('common.view')}</button>
                  </div>
                )}
                {open.you.map(row(true))}
                {!open.you.length && !news && <p className="home-note">{t('trades.noneForYou')}</p>}
              </section>
            )}
            {open.them.length > 0 && (
              <section className="glass-panel home-panel">
                <header><h2>{t('trades.forThem')}</h2></header>
                {open.them.map(row(false))}
              </section>
            )}
            {!open.you.length && !open.them.length && (
              <section className="glass-panel home-panel trades-start">
                <h2>{t('trades.startTitle')}</h2>
                <p>{t(access.canTrade ? 'trades.startHint' : 'trades.startOutside')}</p>
                <button type="button" className="finder-link" onClick={on.start}>{t('trades.new')} <ArrowRight size={15} aria-hidden="true" /></button>
              </section>
            )}
          </>
        )}
      </div>
      <div>
        <TradeBinder cards={data.cards} loading={data.inventoryLoading} users={data.users} onOpen={() => navigate(routePath('collection', 'for-trade'))} />
        <People users={data.users} contacts={data.contacts} on={on} friends={friends.on} />
      </div>
    </div>
  );
}
