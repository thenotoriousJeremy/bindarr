import { useState } from 'react';
import { ChevronRight, Handshake, Inbox, TrendingUp, X } from 'lucide-react';
import CardImage from '../CardImage';
import Modal from '../Modal';
import { gameLabel } from '../../utils/games';
import { useCurrentGame } from '../../utils/currentGame';
import { printingLabel } from '../../utils/cardOptions';
import { displayName } from '../../utils/languages';
import { priceText } from '../../utils/formatPrice';
import { formatCount, joinNames } from '../../utils/translate';
import { shortDay } from '../../utils/valueTimeline';
import { usePhone } from '../../utils/useMediaQuery';
import { useT } from '../../utils/i18n';

// A few names, and that there are more.
const some = (names, t) => (names.length > 3 ? t('home.andMore', { names: names.slice(0, 2).join(', '), n: formatCount(names.length - 2) }) : joinNames(names));

// What there is to do with the cards (GET /api/stats/todo): put some away, answer an
// offer, look at the ones whose price moved this week. A line for what there is only.
export default function Todo({ data, nav, onOpen }) {
  const { t, locale } = useT();
  const phone = usePhone();
  const game = useCurrentGame();
  const [movers, setMovers] = useState(false);
  if (!data) return null;
  const { unsorted, offers, movers: moved } = data;
  const first = moved.cards[0];

  const offer = offers.latest;
  const forWhat = offer && [offer.gives, offer.wants].map(names => some(names, t));
  const lines = [
    unsorted.count > 0 && {
      key: 'loose', Icon: Inbox, title: t('home.loose', { count: unsorted.count }), about: unsorted.since && t('home.looseSince', { date: shortDay(unsorted.since, locale) }),
      go: t('cards.putAway'), onGo: () => nav.openPlace('unsorted'),
    },
    offers.count > 0 && {
      key: 'offer', Icon: Handshake,
      title: offers.count === 1 && offer ? t(offer.type === 'gift' ? 'home.gift' : 'home.offer', { name: offer.from }) : t('home.offers', { count: offers.count }),
      about: offers.count === 1 && offer && (forWhat[0] && forWhat[1] ? t('home.offerFor', { gives: forWhat[0], wants: forWhat[1] }) : forWhat[0] || forWhat[1]),
      go: t('home.look'), onGo: () => nav.goTab('trades'),
    },
    first && {
      key: 'moved', Icon: TrendingUp, title: t('home.moved', { count: moved.count }),
      about: t(first.moved > 0 ? 'home.isUp' : 'home.isDown', { name: displayName(first), amount: priceText(Math.abs(first.moved), first.currency) }),
      go: t('home.seeThem'), onGo: () => setMovers(true),
    },
  ].filter(Boolean);

  return (
    <section className="glass-panel home-panel">
      <header><h2>{t('home.todo')}</h2></header>
      {!lines.length && <p className="home-note">{t('home.allDone')}</p>}
      {lines.map(({ key, Icon, title, about, go, onGo }) => {
        const says = <><span className="home-icon"><Icon size={20} aria-hidden="true" /></span><span><b>{title}</b>{about && <small>{about}</small>}</span></>;
        return phone
          ? <button key={key} type="button" className="home-row" onClick={onGo}>{says}<ChevronRight size={18} aria-hidden="true" /></button>
          : <div key={key} className="home-row">{says}<button type="button" className="finder-chip" onClick={onGo}>{go}</button></div>;
      })}
      {movers && (
        <Modal onClose={() => setMovers(false)} label={t('home.movedTitle')} overlayClassName="modal-overlay modal-overlay--sheet" className="which-card">
          <div className="add-sheet-head">
            <h2>{t('home.movedTitle')}</h2>
            <button type="button" className="finder-tool" onClick={() => setMovers(false)} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
          </div>
          <div className="home-movers">
            {moved.cards.map(card => (
              <button key={`${card.card_id}|${card.printing}`} type="button" className="home-row home-card" onClick={() => { setMovers(false); onOpen({ entries: card.entry_ids }); }}>
                <CardImage card={card} alt="" loading="lazy" />
                <span><b>{displayName(card)}</b><small>{[!game && gameLabel(card.game, true), card.set_name, card.number && `#${card.number}`, card.printing && card.printing !== 'Normal' && printingLabel(t, card.printing, card.game)].filter(Boolean).join(' · ')}</small></span>
                <span className="home-money">
                  <b>{priceText(card.worth, card.currency)}</b>
                  <small className={card.moved > 0 ? 'home-up' : 'home-down'}>{card.moved > 0 ? '+' : '−'}{priceText(Math.abs(card.moved), card.currency)} ({card.moved > 0 ? '+' : '−'}{Math.abs(card.percent)}%)</small>
                </span>
              </button>
            ))}
          </div>
          {moved.count > moved.cards.length && <p className="add-hint">{t('home.movedFirst', { count: moved.cards.length })}</p>}
        </Modal>
      )}
    </section>
  );
}
