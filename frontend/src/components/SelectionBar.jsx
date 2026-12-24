import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Minus, MoreHorizontal, X } from 'lucide-react';
import MenuButton from './MenuButton';
import { formatCount } from '../utils/translate';
import { useMediaQuery, usePhone } from '../utils/useMediaQuery';
import { useT } from '../utils/i18n';

// While cards are being picked: how many are (of `of`), all `total` on the page at once, and
// Done. It stands where the page's own head was, or (`small`) above the cards. `children`
// go before "Select all".
export function SelectHead({ count, total, of = total, onAll, onDone, small, children }) {
  const { t } = useT();
  const phone = usePhone();
  return (
    <div className={`pick-head${small ? ' pick-head--small' : ''}`}>
      <div className="cards-title">
        {!small && !phone && <h2>{t('pick.title')}</h2>}
        <p role="status">{count ? t('pick.chosen', { count: formatCount(count), total: formatCount(of) }) : t('pick.hint')}</p>
      </div>
      <div className="cards-tools">
        {children}
        <button type="button" className="finder-link" onClick={onAll} disabled={!total}>{t(phone || small ? 'pick.allShort' : 'pick.all', { count: formatCount(total) })}</button>
        {onDone && <button type="button" className="btn btn-secondary" onClick={onDone}>{t('common.done')}</button>}
      </div>
    </div>
  );
}

// The box in the corner of a card that can be picked.
export const PickBox = ({ on, partly }) => (
  <span className={`pick-box${on ? ' on' : ''}`} aria-hidden="true">{on && (partly ? <Minus size={18} /> : <Check size={18} />)}</span>
);

// What can be done with the cards picked: one bar at the bottom of the window, the same
// wherever cards are picked. It is there once something is.
//
//   about     what is picked, in words
//   actions   [{ key, label, short, Icon, main, danger, disabled, title, onSelect }], or
//             `groups` (as MenuButton takes them) in place of onSelect for one that asks
//             which. Falsy ones are left out.
//
// With no room for them all, the `main` ones stay and the others are under More; on a
// phone the bar lies over the tabs. It is drawn at the top of its tab, as a panel around the
// cards would be what a fixed bar is placed in, and goes when the tab does.
export default function SelectionBar({ about, actions, onClear }) {
  const { t } = useT();
  const phone = usePhone();
  const narrow = useMediaQuery('(max-width: 1100px)');
  const here = useRef(null);
  const [tab, setTab] = useState(null);
  useLayoutEffect(() => setTab(here.current.closest('.tab-pane')), []);

  const all = actions.filter(Boolean);
  const shown = narrow ? all.filter(a => a.main) : all.filter(a => !a.rare);
  const rest = all.filter(a => !shown.includes(a));
  const inside = ({ Icon, label, short }) => <><Icon size={phone ? 20 : 16} aria-hidden="true" /><span>{phone ? short || label : label}</span></>;
  const bar = (
    <div className="pick-bar" role="toolbar" aria-label={t('pick.bar')}>
      <b role="status">{about}</b>
      {shown.map(a => (a.groups ? (
        <MenuButton key={a.key} label={a.label} groups={a.groups} disabled={a.disabled}>{inside(a)}</MenuButton>
      ) : (
        <button key={a.key} type="button" className={a.solid ? 'is-solid' : undefined} disabled={a.disabled} title={a.title} onClick={a.onSelect}>{inside(a)}</button>
      )))}
      {rest.length > 0 && <MenuButton label={t('panel.more')} groups={[{ items: rest }]}>{inside({ Icon: MoreHorizontal, label: t('panel.more') })}</MenuButton>}
      <button type="button" className="pick-clear" onClick={onClear} aria-label={t('pick.clear')} title={t('pick.clear')}><X size={18} aria-hidden="true" /></button>
    </div>
  );
  return <><span ref={here} hidden />{tab ? createPortal(bar, tab) : bar}</>;
}
