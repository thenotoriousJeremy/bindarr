import { ArrowLeftRight, Gift } from 'lucide-react';
import { conditionLabel, printingLabel } from '../../utils/cardOptions';
import { useT } from '../../utils/i18n';
import {
  cardLocationLabel, costText, gradeText, otherParty, sameUser, timestampText, transferRole,
} from '../../utils/transferView';

// One item line of a transfer: the snapshot taken when it was offered, so it
// still reads the same after the copy has moved. `location` is where your own
// copy sits now, while the offer is open.
export function TransferItemRow({ item, me, location = null, showCost = true }) {
  const { t, locale } = useT();
  const snapshot = item.item_snapshot || item;
  const sentByMe = sameUser(item.from_user_id, me);
  const cost = sentByMe ? item.purchase_cost : item.received_cost;
  const name = snapshot.name || snapshot.product_name || t('transfer.unknownItem');
  const details = item.item_type === 'card'
    ? [
      snapshot.set_name,
      snapshot.number && `#${snapshot.number}`,
      snapshot.printing && `${t('transfer.printing')}: ${printingLabel(t, snapshot.printing, snapshot.game)}`,
      gradeText(snapshot) || (snapshot.condition && conditionLabel(t, snapshot.condition)),
      snapshot.language,
    ]
    : [snapshot.sealed_type, snapshot.origin_product_name && t('transfer.fromProduct', { product: snapshot.origin_product_name })];
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem', padding: '0.45rem 0', borderBottom: '1px solid var(--border-glass)' }}>
      <div style={{ minWidth: 0 }}>
        <strong style={{ color: 'var(--text-strong)' }}>
          {item.quantity > 1 ? t('transfer.quantityTimes', { count: Number(item.quantity), item: name }) : name}
        </strong>
        <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{details.filter(Boolean).join(' · ')}</div>
        {location && item.item_type === 'card' && (
          <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
            {t('transfer.location')}: {cardLocationLabel(location, t)}
          </div>
        )}
      </div>
      {showCost && (
        <span style={{ whiteSpace: 'nowrap', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
          {costText(cost, locale) ?? t('transfer.unknownCost')}
        </span>
      )}
    </div>
  );
}

// One step of a negotiation that is over, as the viewer saw it. An offer still open is
// answered on its own page (OfferPage.jsx).
export default function TransferCard({ transfer, me }) {
  const { t, locale } = useT();
  const partner = otherParty(transfer, me).name || t('transfer.unknownUser');
  const when = timestampText(transfer.completed_at || transfer.updated_at || transfer.created_at, locale);
  return (
    <article className="glass-panel trade-step">
      <header>
        {transfer.transfer_type === 'gift' ? <Gift size={16} aria-hidden="true" /> : <ArrowLeftRight size={16} aria-hidden="true" />}
        <b>{t(transferRole(transfer, me) === 'incoming' ? 'transfer.fromUser' : 'transfer.toUser', { user: partner })}</b>
        <span>{t(`transfer.status.${transfer.status}`)}</span>
        {when && <small>{when}</small>}
      </header>
      {transfer.message && <p>{transfer.message}</p>}
      {(transfer.items || []).map(item => <TransferItemRow key={item.id} item={item} me={me} />)}
    </article>
  );
}
