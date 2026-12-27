import { useEffect, useRef } from 'react';
import { Plus } from 'lucide-react';
import Price from '../Price';
import WishlistHeart from '../WishlistHeart';
import { printingsUrl } from '../../utils/finder';
import { gameOfCard, showsWorth } from '../../utils/games';
import { useApi } from '../../utils/useApi';
import { useT } from '../../utils/i18n';

const AT_ONCE = 60;
const ASKS = 15;

// Every printing of the card, with how many you have of each. With copies the others can
// be added, without any they can be wanted. `onWrong` is there for copies filed under
// another printing than the one they are.
export default function CardPrintings({ card, owned, onAdd, onWrong, showToast }) {
  const { t } = useT();
  const { data, error, refetch } = useApi(printingsUrl({ name: card.name, game: gameOfCard(card), sort: 'new', limit: AT_ONCE, deep: true }));
  // Sets still being looked up come in one by one.
  const asked = useRef(0);
  const more = !!data?.asking;
  useEffect(() => {
    if (!more || asked.current >= ASKS) return undefined;
    const timer = setTimeout(() => { asked.current += 1; refetch(); }, 1000);
    return () => clearTimeout(timer);
  }, [more, data, refetch]);

  const here = card.card_id || card.id;
  const rows = data?.printings?.rows || [];
  if (!data && !error) return <div className="spinner" />;
  return (
    <>
      {rows.length ? (
        <ul className="card-printings">
          {rows.map(({ card: one, have }) => (
            <li key={one.id} aria-current={one.id === here ? 'true' : undefined}>
              <span>{one.set_name}<small>#{one.number}{have > 0 && ` · ${t('panel.have', { count: have })}`}</small></span>
              <b>{showsWorth(one.game, one.price_trend) && <Price value={one.price_trend} currency={one.price_currency} />}</b>
              {one.id === here && owned ? <small>{t('panel.thisOne')}</small>
                : owned ? <button type="button" className="finder-chip" onClick={() => onAdd(one)} aria-label={t('panel.addPrinting', { set: one.set_name, number: one.number })}><Plus size={16} aria-hidden="true" /> {t('common.add')}</button>
                  : <WishlistHeart card={one} showToast={showToast} variant="plain" size={18} />}
            </li>
          ))}
        </ul>
      ) : <p className="add-hint">{t(error ? 'panel.errPrintings' : 'scan.noOtherPrintings')}</p>}
      {owned && <button type="button" className="finder-link" onClick={onWrong}>{t('scan.changePrinting')}</button>}
    </>
  );
}
