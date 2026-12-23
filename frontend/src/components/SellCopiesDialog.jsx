import { useEffect, useId, useState } from 'react';
import { X, Coins, RefreshCw } from 'lucide-react';
import Modal from './Modal';
import CardImage from './CardImage';
import { SalePricingMode, SaleSummary } from './SaleFields';
import { useT } from '../utils/i18n';
import { useFx } from '../utils/useFx';
import { apiErrorText } from '../utils/apiError';
import { fetchJson, isAbortError, sendJson } from '../utils/request';
import { currencySymbol, priceText } from '../utils/formatPrice';
import { readAmount, saleRequest, splitTotal } from '../utils/sale';
import { undoToast } from '../utils/undo';
import { getCardDisplayName } from '../utils/langHelper';
import { conditionShort, printingLabel } from '../utils/cardOptions';
import { gradeText } from '../utils/transferView';

// Sell some of your copies: they leave the collection as a sale recorded among the
// outside deals (Trades), and what they fetched counts toward the realized
// gain on Home.
//
//   entryIds   the copies' collection entry ids (one copy each)
//   onDone     called with the server's answer once the sale is recorded, and again
//              with { undone: true } if its Undo puts the copies back
//   onClose    closes the dialog; it calls this itself after a sale
//   head       something to ask first, above the copies (which of them)
//   showToast  the app's toast: says what was recorded, with Undo (the trash batch
//              the sold copies went to)
//
// It loads the copies itself (POST /api/collection/lookup), so it needs nothing
// but their ids.
export default function SellCopiesDialog({ entryIds, head, onDone, onClose, showToast }) {
  const { t } = useT();
  const idsKey = (entryIds || []).map(Number).filter(id => Number.isSafeInteger(id) && id > 0).join(',');
  const [copies, setCopies] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [contacts, setContacts] = useState([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const ids = idsKey ? idsKey.split(',').map(Number) : [];
    setCopies(null);
    setLoadError(null);
    if (ids.length) {
      sendJson('/api/collection/lookup', 'POST', { entry_ids: ids }, { signal: controller.signal })
        .then(({ data }) => setCopies(Array.isArray(data) ? data : []))
        .catch((err) => {
          if (isAbortError(err)) return;
          setLoadError(err);
          setCopies([]);
        });
    } else {
      setCopies([]);
    }
    // The buyer may be one of the outside-deal contacts. Without them, a name can
    // still be typed.
    fetchJson('/api/transfers/external/contacts', { signal: controller.signal })
      .then(({ data }) => setContacts(Array.isArray(data?.contacts) ? data.contacts : []))
      .catch(() => {});
    return () => controller.abort();
  }, [idsKey]);

  const submit = async (body) => {
    setSaving(true);
    setSaveError('');
    try {
      const { data } = await sendJson('/api/transfers/external', 'POST', body);
      const count = body.given_items.reduce((n, item) => n + (item.quantity || 1), 0);
      const recorded = t('sale.recorded', { count });
      const undo = data?.trash_batch ? { kind: 'trash', batch: data.trash_batch } : null;
      showToast?.(
        data?.warnings?.length ? `${recorded} ${t('transfer.external.deckWarning')}` : recorded,
        undoToast(undo, { showToast, t, onDone: () => onDone?.({ ...data, undone: true }) })
      );
      onDone?.(data);
      onClose?.();
    } catch (err) {
      if (!isAbortError(err)) setSaveError(apiErrorText(t, err?.body, 'sale.errSave'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal onClose={onClose} label={t('sale.title')} dirty={dirty}
      className="glass-panel" style={{ width: '620px', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.9rem', background: 'var(--bg-secondary)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
        <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
          <Coins size={18} style={{ color: 'var(--accent-yellow)' }} /> {t('sale.title')}
        </h3>
        <button type="button" className="btn btn-secondary btn-icon-only" onClick={onClose} aria-label={t('common.close')}
          style={{ width: '28px', height: '28px', padding: 0 }}>
          <X size={15} />
        </button>
      </div>
      <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('sale.subtitle')}</p>
      {head}
      {copies === null && <div className="spinner" aria-label={t('common.loading')} />}
      {copies !== null && copies.length === 0 && (
        <p role="alert" style={{ margin: 0, color: loadError ? 'var(--accent-red)' : 'var(--text-muted)', textAlign: 'center', padding: '1rem 0' }}>
          {loadError ? apiErrorText(t, loadError.body, 'sale.errLoad') : t('sale.noneFound')}
        </p>
      )}
      {copies !== null && copies.length > 0 && (
        <SaleForm copies={copies} contacts={contacts} saving={saving} error={saveError}
          onSubmit={submit} onCancel={onClose} onDirty={setDirty} />
      )}
    </Modal>
  );
}

// The form itself, drawn from rows already loaded (the full collection rows lookup
// returns): each copy with what it is worth and what was paid, the buyer, the price,
// and what the sale adds up to. `onSubmit` gets the request (utils/sale saleRequest).
export function SaleForm({ copies, contacts = [], saving = false, error = '', onSubmit, onCancel, onDirty }) {
  const { t } = useT();
  const { show } = useFx();
  const id = useId();
  const [contactId, setContactId] = useState('');
  const [buyerName, setBuyerName] = useState('');
  const [pricing, setPricing] = useState('total');
  const [total, setTotal] = useState('');
  const [prices, setPrices] = useState({});
  const symbol = currencySymbol();

  const touched = () => onDirty?.(true);
  const keyOf = (copy) => `card:${copy.entry_id}`;
  const copiesOf = (copy) => Math.max(1, Number(copy.quantity) || 1);
  // What each copy is worth to its owner (price_trend: by condition, nothing for a
  // proxy), in the display currency where a rate allows: what a total is split by.
  const worth = (copy) => show(copy.price_trend || 0, copy.price_currency);

  // A total's share for each row, as the server will split it, copy by copy.
  const totalAmount = readAmount(total);
  const shares = new Map();
  if (pricing === 'total' && totalAmount != null) {
    const perCopy = copies.flatMap(copy => Array.from({ length: copiesOf(copy) }, () => ({ copy, weight: worth(copy).amount })));
    splitTotal(perCopy.map(c => c.weight), totalAmount).forEach((share, index) => {
      const key = keyOf(perCopy[index].copy);
      shares.set(key, Math.round(((shares.get(key) || 0) + share) * 100) / 100);
    });
  }

  const items = copies.map(copy => ({ type: 'card', id: copy.entry_id, quantity: copiesOf(copy) }));
  const request = saleRequest({ items, pricing, total, prices, contactId: contactId || null, buyerName });
  const lines = copies.map(copy => ({
    price: pricing === 'each' ? readAmount(prices[keyOf(copy)]) : null,
    cost: copy.purchase_price,
    copies: copiesOf(copy),
  }));
  const placeholderTotal = copies.reduce((sum, copy) => sum + worth(copy).amount * copiesOf(copy), 0);

  return (
    <form
      onSubmit={(event) => { event.preventDefault(); if (request && !saving) onSubmit(request); }}
      style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}
    >
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
        {copies.map((copy) => {
          const key = keyOf(copy);
          const name = getCardDisplayName(copy.name, copy.language, copy.printed_name, copy.game) || copy.card_id;
          const grade = gradeText(copy);
          const details = [
            [copy.set_name, copy.number && `#${copy.number}`].filter(Boolean).join(' · '),
            grade || conditionShort(t, copy.condition),
            copy.printing && copy.printing !== 'Normal' ? printingLabel(t, copy.printing, copy.game) : null,
          ].filter(Boolean).join(' · ');
          const count = copiesOf(copy);
          return (
            <li key={key} style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', padding: '0.5rem', border: '1px solid var(--border-glass)', borderRadius: 'var(--radius-sm)', background: 'var(--surface-1)' }}>
              <CardImage card={copy} alt={name} loading="lazy" style={{ width: '40px', borderRadius: '4px', flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ color: 'var(--text-strong)', fontWeight: 700, fontSize: '0.88rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {count > 1 ? `${count}× ${name}` : name}
                </div>
                <div style={{ color: 'var(--text-secondary)', fontSize: '0.72rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{details}</div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>
                  {t('sale.worth', { price: worth(copy).text })}
                  {' · '}
                  {copy.purchase_price == null || copy.purchase_price === '' ? t('sale.notPaid') : t('sale.paid', { price: priceText(copy.purchase_price) })}
                </div>
              </div>
              {pricing === 'each' ? (
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', margin: 0, flexShrink: 0 }}>
                  <span aria-hidden="true" style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>{symbol}</span>
                  <input
                    className="input-control"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={prices[key] ?? ''}
                    placeholder={worth(copy).amount ? String(worth(copy).amount) : '0'}
                    aria-label={t('sale.priceFor', { item: name })}
                    onChange={(event) => { setPrices(current => ({ ...current, [key]: event.target.value })); touched(); }}
                    style={{ width: '6.5rem', padding: '0.4rem 0.5rem' }}
                  />
                </label>
              ) : shares.has(key) ? (
                <span style={{ flexShrink: 0, color: 'var(--accent-yellow)', fontWeight: 700, fontSize: '0.82rem' }}>
                  {t('sale.gets', { price: priceText(shares.get(key)) })}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.65rem' }}>
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label htmlFor={`${id}-buyer`}>{t('sale.buyer')}</label>
          <select id={`${id}-buyer`} className="select-control" value={contactId}
            onChange={(event) => { setContactId(event.target.value); touched(); }}>
            <option value="">{t('sale.noBuyer')}</option>
            {contacts.map(contact => <option key={contact.id} value={String(contact.id)}>{contact.name}</option>)}
          </select>
        </div>
        {!contactId && (
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={`${id}-buyer-name`}>{t('sale.buyerName')}</label>
            <input id={`${id}-buyer-name`} className="input-control" value={buyerName} maxLength={100}
              onChange={(event) => { setBuyerName(event.target.value); touched(); }} />
          </div>
        )}
      </div>

      <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <legend style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', fontWeight: 600, marginBottom: '0.35rem' }}>{t('sale.pricing')}</legend>
        <SalePricingMode value={pricing} onChange={(mode) => { setPricing(mode); touched(); }} disabled={saving} />
        {pricing === 'total' && (
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={`${id}-total`}>{t('sale.total')}</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <span aria-hidden="true" style={{ color: 'var(--text-secondary)' }}>{symbol}</span>
              <input id={`${id}-total`} className="input-control" type="number" inputMode="decimal" min="0" step="0.01"
                value={total}
                placeholder={placeholderTotal ? String(Math.round(placeholderTotal * 100) / 100) : '0'}
                onChange={(event) => { setTotal(event.target.value); touched(); }}
                style={{ maxWidth: '12rem' }} />
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.35rem' }}>{t('sale.totalHint')}</div>
          </div>
        )}
      </fieldset>

      {(pricing === 'total' ? totalAmount != null : lines.some(line => line.price != null)) && (
        <SaleSummary lines={lines} total={pricing === 'total' ? totalAmount : null} />
      )}
      {!request && <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('sale.needsPrice')}</div>}
      {error && <div role="alert" style={{ color: 'var(--accent-red)', fontSize: '0.85rem' }}>{error}</div>}

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={saving}>{t('common.cancel')}</button>
        <button type="submit" className="btn btn-primary" disabled={saving || !request}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
          {saving ? <RefreshCw size={15} className="spin-animation" /> : <Coins size={15} />}
          {t(saving ? 'sale.saving' : 'sale.save')}
        </button>
      </div>
    </form>
  );
}
