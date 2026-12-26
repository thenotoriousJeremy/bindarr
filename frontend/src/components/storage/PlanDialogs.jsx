import { useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from '../Modal';
import CardImage from '../CardImage';
import Price from '../Price';
import { useApi } from '../../utils/useApi';
import { displayName } from '../../utils/languages';
import { matchingChoices } from '../../utils/plannedPockets';
import { resolveCardPrice } from '../../utils/resolveCardPrice';
import { useT } from '../../utils/i18n';
import './PageMenu.css';
import './PlannedPockets.css';

// A wishlist can hold thousands of cards; past this many, search.
const SHOWN = 100;

const printing = (card) => [card.set_name, card.number && `#${card.number}`].filter(Boolean).join(' · ');

function CardPrice({ card }) {
  const price = resolveCardPrice(card);
  return price > 0 ? <Price value={price} currency={card.price_currency} /> : null;
}

// Picking a card from the wishlists for an empty pocket.
function PlanPicker({ location, pocket, onPick, onClose }) {
  const { t } = useT();
  const [query, setQuery] = useState('');
  const { data, error } = useApi(`/api/planned-pockets/choices?location_id=${location.id}`);
  const found = matchingChoices(data?.cards || [], query);
  return (
    <Modal onClose={onClose} labelledBy="plan-picker-title" className="glass-panel page-dialog plan-picker">
      <h3 id="plan-picker-title">{t('planned.title', { n: pocket })}</h3>
      <input type="search" className="input-control" data-autofocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('planned.search')} aria-label={t('planned.search')} />
      {!data && !error && <div className="spinner" />}
      {error && !data && <p role="alert">{t('planned.errChoices')}</p>}
      {data && !found.length && <p className="plan-note">{t(data.cards.length ? 'planned.noMatch' : 'planned.none')}</p>}
      <ul className="plan-choices">
        {found.slice(0, SHOWN).map(card => (
          <li key={card.card_id}>
            <button type="button" className="plan-choice" onClick={() => onPick(card)}>
              <CardImage card={card} alt="" loading="lazy" decoding="async" />
              <span>
                <strong>{displayName(card)}</strong>
                <span>{printing(card)} <CardPrice card={card} /></span>
                {card.in.length > 0 && <span>{t('planned.in', { names: card.in.join(', ') })}</span>}
                {card.planned.length > 0 && <span>{t('planned.plannedIn', { names: card.planned.join(', ') })}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {found.length > SHOWN && <p className="plan-note">{t('planned.more', { count: found.length - SHOWN })}</p>}
      <div className="page-dialog-buttons">
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
      </div>
    </Modal>
  );
}

// One planned card: what it is, and taking it off the pocket.
function PlanSheet({ plan, onOpenCard, onRemove, onClose }) {
  const { t } = useT();
  return (
    <Modal onClose={onClose} labelledBy="plan-sheet-title" className="glass-panel page-dialog plan-sheet">
      <h3 id="plan-sheet-title">{displayName(plan)}</h3>
      <CardImage card={plan} alt="" />
      <p className="plan-note">{t('planned.title', { n: plan.pocket })} · {printing(plan)} <CardPrice card={plan} /></p>
      <div className="page-dialog-buttons">
        <button type="button" className="btn btn-secondary" onClick={onRemove}>{t('planned.remove')}</button>
        <button type="button" className="btn btn-primary" data-autofocus onClick={onOpenCard}>{t('planned.open')}</button>
      </div>
    </Modal>
  );
}

export default function PlanDialogs({ location, planned, onOpenCard }) {
  const { picking, setPicking, plan, opened, setOpened, remove } = planned;
  if (picking) {
    return createPortal(<PlanPicker location={location} pocket={picking.pocket} onPick={plan} onClose={() => setPicking(null)} />, document.body);
  }
  if (!opened) return null;
  return createPortal(
    <PlanSheet
      plan={opened}
      onClose={() => setOpened(null)}
      onRemove={() => remove(opened)}
      onOpenCard={() => { setOpened(null); onOpenCard({ ...opened, id: opened.card_id, price_trend: resolveCardPrice(opened) }); }}
    />,
    document.body,
  );
}
