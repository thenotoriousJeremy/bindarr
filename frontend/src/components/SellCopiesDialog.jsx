import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import Modal from './Modal';
import CardImage from './CardImage';
import { SalePricingMode } from './SaleFields';
import { useT } from '../utils/i18n';
import { useFx } from '../utils/useFx';
import { apiErrorText } from '../utils/apiError';
import { fetchJson, isAbortError, sendJson } from '../utils/request';
import { currencySymbol, priceText } from '../utils/formatPrice';
import { gainOnPaid, readAmount, saleRequest, splitTotal } from '../utils/sale';
import { localInputValue } from '../utils/addedAt';
import { formatCount } from '../utils/translate';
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
const copiesOf = (copy) => Math.max(1, Number(copy.quantity) || 1);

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
        data?.warnings?.length ? `${recorded} · ${t('transfer.external.deckWarning')}` : recorded,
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
    <Modal onClose={onClose} label={t('sale.title')} dirty={dirty} className="add-sheet copy-form bulk-form">
      <div className="add-sheet-head">
        <h2>{copies?.length ? t('sale.sellN', { count: copies.reduce((n, copy) => n + copiesOf(copy), 0) }) : t('sale.title')}</h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      {head}
      {copies === null && <div className="spinner" aria-label={t('common.loading')} />}
      {copies !== null && copies.length === 0 && (
        <p role={loadError ? 'alert' : undefined} className="find-empty">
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

// "Somebody else", whose name is typed.
const OTHER = 'other';

// The form itself, drawn from rows already loaded (the full collection rows lookup
// returns): each copy with what it is worth and what was paid, the buyer, the price,
// and what the sale adds up to. `onSubmit` gets the request (utils/sale saleRequest).
export function SaleForm({ copies, contacts = [], saving = false, error = '', onSubmit, onCancel, onDirty }) {
  const { t } = useT();
  const { show } = useFx();
  const [contactId, setContactId] = useState('');
  const [buyerName, setBuyerName] = useState('');
  const [today] = useState(() => localInputValue(new Date()).slice(0, 10));
  const [soldOn, setSoldOn] = useState(today);
  const [pricing, setPricing] = useState('total');
  const [total, setTotal] = useState('');
  const [prices, setPrices] = useState({});
  const symbol = currencySymbol();

  const touched = () => onDirty?.(true);
  const keyOf = (copy) => `card:${copy.entry_id}`;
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
  const other = contactId === OTHER;
  const request = soldOn && soldOn <= today ? saleRequest({
    items, pricing, total, prices, contactId: other ? null : contactId || null, buyerName: other ? buyerName : '', soldOn: soldOn === today ? '' : soldOn,
  }) : null;
  const priceOf = (copy) => (pricing === 'each' ? readAmount(prices[keyOf(copy)]) : shares.has(keyOf(copy)) ? shares.get(keyOf(copy)) / copiesOf(copy) : null);
  const count = copies.reduce((n, copy) => n + copiesOf(copy), 0);
  const ahead = gainOnPaid(copies.map(copy => ({ price: priceOf(copy), cost: copy.purchase_price, copies: copiesOf(copy) })));
  const way = ahead.gain > 0 ? 'up' : ahead.gain < 0 ? 'down' : 'even';
  const summary = [
    pricing === 'total' && totalAmount != null && count > 1 && t('sale.shared'),
    ahead.copies > 0 && (ahead.copies === count
      ? t(`sale.${way}`, { amount: priceText(Math.abs(ahead.gain)) })
      : t(`sale.${way}On`, { amount: priceText(Math.abs(ahead.gain)), count: ahead.copies })),
  ].filter(Boolean).join(' · ');
  const placeholderTotal = copies.reduce((sum, copy) => sum + worth(copy).amount * copiesOf(copy), 0);
  const money = (label, value, placeholder, onChange, props) => (
    <div className="copy-money">
      <i aria-hidden="true">{symbol}</i>
      <input className="input-control" inputMode="decimal" maxLength={14} aria-label={label} value={value} placeholder={placeholder ? placeholder.toFixed(2) : '0.00'}
        onChange={(event) => { onChange(event.target.value); touched(); }} {...props} />
    </div>
  );

  return (
    <form onSubmit={(event) => { event.preventDefault(); if (request && !saving) onSubmit(request); }}>
      <div className="copy-fields sale-who">
        <label className="add-field">
          <span>{t('trades.colTo')}</span>
          <select className="select-control" value={contactId} onChange={(event) => { setContactId(event.target.value); touched(); }}>
            <option value="">{t('sale.noBuyer')}</option>
            {contacts.map(contact => <option key={contact.id} value={String(contact.id)}>{contact.name}</option>)}
            <option value={OTHER}>{t('trades.someoneElse')}</option>
          </select>
        </label>
        <label className="add-field">
          <span>{t('trades.colWhen')}</span>
          <input type="date" className="input-control" value={soldOn} max={today} required onChange={(event) => { setSoldOn(event.target.value); touched(); }} />
        </label>
        {other && (
          <label className="add-field sale-name">
            <span>{t('common.name')}</span>
            <input className="input-control" value={buyerName} maxLength={100} data-autofocus onChange={(event) => { setBuyerName(event.target.value); touched(); }} />
          </label>
        )}
      </div>

      <div className="sale-price">
        <SalePricingMode value={pricing} onChange={(mode) => { setPricing(mode); touched(); }} disabled={saving} />
        {pricing === 'total' && (
          <div className="add-field">
            <span aria-hidden="true">{t('trades.colSold')}</span>
            {money(t('trades.colSold'), total, placeholderTotal, setTotal, { 'data-autofocus': '' })}
          </div>
        )}
      </div>

      <ul className="sale-cards">
        {copies.map((copy) => {
          const key = keyOf(copy);
          const name = getCardDisplayName(copy.name, copy.language, copy.printed_name, copy.game) || copy.card_id;
          const kind = [gradeText(copy) || (copy.condition !== 'Near Mint' && conditionShort(t, copy.condition)), copy.printing && copy.printing !== 'Normal' && printingLabel(t, copy.printing, copy.game)].filter(Boolean).join(' · ');
          const n = copiesOf(copy);
          const paid = copy.purchase_price != null && copy.purchase_price !== '' && priceText(copy.purchase_price);
          return (
            <li key={key}>
              <CardImage card={copy} alt="" loading="lazy" />
              <div>
                <b>{n > 1 ? `${formatCount(n)}× ${name}` : name}</b>
                <span>{[kind, t(paid ? 'sale.worthPaid' : 'sale.worthUnpaid', { price: worth(copy).text, paid })].filter(Boolean).join(' · ')}</span>
              </div>
              {pricing === 'each'
                ? money(t('sale.priceFor', { item: name }), prices[key] ?? '', worth(copy).amount, (value) => setPrices(current => ({ ...current, [key]: value })))
                : shares.has(key) && <strong>{priceText(shares.get(key))}</strong>}
            </li>
          );
        })}
      </ul>
      <p className="sale-sum" role="status">{summary || t('sale.needsPrice')}</p>
      {error && <p role="alert" className="cards-bad">{error}</p>}

      <div className="copy-form-foot">
        <p>{t('sale.leave')}</p>
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={saving}>{t('common.cancel')}</button>
        <button type="submit" className="btn btn-primary" disabled={saving || !request}>{saving ? t('common.saving') : t('sale.sellN', { count })}</button>
      </div>
    </form>
  );
}
