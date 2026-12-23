import { ArrowLeftRight, Camera, HandCoins, Link2, Lock, MoreHorizontal, Package, PackageOpen } from 'lucide-react';
import MenuButton from '../MenuButton';
import { priceText } from '../../utils/formatPrice';
import { canOpen, dayText, isMine, openedWorth } from '../../utils/sealedView';
import { sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { useFx } from '../../utils/useFx';
import { useT } from '../../utils/i18n';

// The units of one purchase. Pressing an opened one shows what came out of it.
export default function CopyRows({ purchase, units, selected, onSelect, opening, onOpenUnit, onReseal, onLink, onChanged, showToast, onProposeTrade, onSell }) {
  const { t, locale } = useT();
  const { fx, currency } = useFx();
  const bought = [dayText(purchase.purchase_date, locale), purchase.unit_price != null && priceText(purchase.unit_price)].filter(Boolean).join(', ');

  const forTrade = async (unit) => {
    try {
      await sendJson(`/api/transfers/sealed/${unit.id}/trade`, 'PUT', { is_trade: !unit.is_trade });
      onChanged();
    } catch (err) {
      showToast?.(failureText(t, err, 'sealed.errSave'), { error: true });
    }
  };

  return (
    <section className="glass-panel home-panel">
      <header><h2>{t('sealed.yours')}</h2></header>
      {!units && <p className="home-note" role="status">{t('common.loading')}</p>}
      <ul className="sealed-units">
        {[...(units || [])].sort((a, b) => !!a.opened_at - !!b.opened_at).map((unit) => {
          const mine = isMine(unit, purchase);
          const { worth, gain } = openedWorth(unit.card_value, purchase.unit_price, currency, fx);
          const worthText = worth && (worth.total != null ? priceText(worth.total, worth.currency) : worth.subtotals.map(x => priceText(x.amount, x.currency)).join(' + '));
          const sealedSub = bought && t('sealed.boughtOn', { what: bought });
          const openedSub = unit.can_view_cards && [
            unit.expected_cards > 0 ? t('sealed.linkedOfExpected', { linked: unit.linked_cards, expected: unit.expected_cards })
              : unit.linked_cards > 0 ? t('sealed.cardCount', { count: unit.linked_cards }) : t('sealed.noLinkedCards'),
            worthText && t('sealed.worthToday', { price: worthText }),
          ].filter(Boolean).join(', ');
          const about = [
            units.length > 1 && t('sealed.unitLabel', { n: unit.unit_number }),
            unit.claimed_by_username && !unit.claimed_by_me && t('sealed.claimedBy', { user: unit.claimed_by_username }),
            unit.opened_at ? openedSub : sealedSub,
          ].filter(Boolean).join(' · ');
          const name = unit.opened_at ? t('sealed.openedOn', { date: dayText(unit.opened_at, locale) }) : t('sealed.sealed');
          const items = [
            canOpen(unit) && { key: 'open', label: t(mine ? 'sealed.openOne' : 'sealed.openAndClaim'), Icon: PackageOpen, disabled: opening.busy, onSelect: () => onOpenUnit(unit) },
            !unit.opened_at && mine && onSell && { key: 'sell', label: t('sealed.sellOne'), Icon: HandCoins, onSelect: () => onSell(unit) },
            !unit.opened_at && mine && onProposeTrade && { key: 'trade', label: t('inspector.proposeTrade'), Icon: ArrowLeftRight, onSelect: () => onProposeTrade(unit) },
            unit.opened_at && unit.can_view_cards && { key: 'scan', label: t('sealed.scanMore'), Icon: Camera, onSelect: () => opening.scan(purchase, unit) },
            unit.opened_at && unit.can_view_cards && { key: 'link', label: t('sealed.linkCards'), Icon: Link2, onSelect: () => onLink(unit) },
            unit.opened_at && unit.can_toggle && { key: 'reseal', label: t('sealed.sealAgain'), Icon: Lock, onSelect: () => onReseal(unit) },
          ].filter(Boolean);
          const Icon = unit.opened_at ? PackageOpen : Package;
          const text = <><b>{name}</b>{about && <small>{about}</small>}</>;
          return (
            <li key={unit.id} className={selected === unit.id ? 'is-selected' : undefined}>
              <span className="sealed-picture" aria-hidden="true"><Icon size={20} /></span>
              {unit.opened_at && unit.can_view_cards
                ? <button type="button" className="sealed-unit-name" aria-pressed={selected === unit.id} onClick={() => onSelect(unit.id)}>{text}</button>
                : <span className="sealed-unit-name">{text}</span>}
              {!unit.opened_at && mine && onProposeTrade && (
                <button type="button" className="finder-chip" aria-pressed={!!unit.is_trade} onClick={() => forTrade(unit)}>
                  <ArrowLeftRight size={15} aria-hidden="true" /> {t('sealed.forTrade')}
                </button>
              )}
              {gain != null && <b className={gain < 0 ? 'home-down' : 'home-up'}>{gain < 0 ? '−' : '+'}{priceText(Math.abs(gain))}</b>}
              {items.length > 0 && (
                <MenuButton label={t('sealed.unitActions', { n: unit.unit_number })} buttonClassName="finder-tool" groups={[{ items }]}>
                  <MoreHorizontal size={18} aria-hidden="true" />
                </MenuButton>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
