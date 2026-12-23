import { useState } from 'react';
import { useT } from '../utils/i18n';
import { localInputValue } from '../utils/addedAt';
import { useFx } from '../utils/useFx';
import { currencySymbol } from '../utils/formatPrice';
import { failureText } from '../utils/apiError';
import { sendJson } from '../utils/request';
import { useOneGame } from '../utils/currentGame';
import GameChips from './GameChips';
import SealedCatalogPicker from './SealedCatalogPicker';
import SealedTemplateEditor from './SealedTemplateEditor';

// Add/edit a sealed product purchase: pick (or type) the product, then store,
// date, quantity and unit price. Creating N quantity creates N individually
// trackable sealed units server-side (POST /api/sealed/purchases).
export default function SealedPurchaseForm({ initial, onSaved, onCancel, showToast }) {
  const { t } = useT();
  const editing = !!initial?.id;
  const [newGame, pickGame] = useOneGame('prices');
  const game = initial?.game || newGame;
  const [product, setProduct] = useState(initial ? {
    product_id: initial.product_id, name: initial.product_name,
    group_name: initial.set_name, sealed_type: initial.sealed_type, image_url: initial.image_url,
  } : null);
  const [store, setStore] = useState(initial?.store || '');
  const [purchaseDate, setPurchaseDate] = useState(initial?.purchase_date || localInputValue(new Date()).slice(0, 10));
  const [quantity, setQuantity] = useState(initial?.quantity || 1);
  const [unitPrice, setUnitPrice] = useState(initial?.unit_price ?? '');
  const [marketValue, setMarketValue] = useState(initial?.market_value ?? '');
  const [marketValueChanged, setMarketValueChanged] = useState(false);
  const [notes, setNotes] = useState(initial?.notes || '');
  const [availableToAll, setAvailableToAll] = useState(Boolean(initial?.available_to_all));
  const [contentsNote, setContentsNote] = useState(initial?.contents_note || '');
  const [busy, setBusy] = useState(false);
  const { currency, show } = useFx();
  // A value fetched from TCGplayer is in dollars. Until it is typed over (and so
  // becomes the person's own, in their currency) the box shows it converted, or
  // nothing when there is no rate: never a dollar figure beside another sign.
  const catalogValue = !marketValueChanged && initial?.market_value != null && initial.market_value_source === 'tcgcsv'
    ? show(initial.market_value, 'USD')
    : null;
  const shownMarketValue = !catalogValue ? marketValue : catalogValue.currency === currency ? catalogValue.amount : '';
  const symbol = <span aria-hidden="true" style={{ color: 'var(--text-secondary)' }}>{currencySymbol(currency)}</span>;

  const save = async () => {
    if (!editing && !product?.name) { showToast?.(t('sealed.errNoProduct'), { error: true }); return; }
    setBusy(true);
    try {
      const body = editing
        ? {
          store, purchase_date: purchaseDate, unit_price: parseFloat(unitPrice) || 0, quantity: parseInt(quantity, 10) || 1, notes,
          market_value: marketValue === '' ? null : parseFloat(marketValue),
          contents_note: contentsNote,
          available_to_all: availableToAll,
        }
        : {
          product_id: product.product_id || null, product_name: product.name, set_name: product.group_name,
          sealed_type: product.sealed_type, image_url: product.image_url, game,
          store, purchase_date: purchaseDate, unit_price: parseFloat(unitPrice) || 0,
          quantity: parseInt(quantity, 10) || 1, notes,
          market_value: marketValue === '' ? null : parseFloat(marketValue),
          contents_note: contentsNote,
          available_to_all: availableToAll,
        };
      if (editing && !marketValueChanged) delete body.market_value;
      const { data } = editing
        ? await sendJson(`/api/sealed/purchases/${initial.id}`, 'PUT', body)
        : await sendJson('/api/sealed/purchases', 'POST', body);
      showToast?.(t(editing ? 'sealed.updated' : 'sealed.added'));
      onSaved?.(data.purchase);
    } catch (err) {
      showToast?.(failureText(t, err, 'sealed.errSave'), { error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="glass-panel" style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      {/* A product found is of the game it was found in; a name typed in is of any. */}
      {!editing && pickGame && (
        <GameChips feature="prices" value={game} onChange={(value) => { pickGame(value); setProduct(chosen => (chosen?.product_id ? null : chosen)); }} />
      )}
      {!editing && <SealedCatalogPicker game={game} onPick={setProduct} />}
      {editing && <div style={{ fontWeight: 600, color: 'var(--text-strong)' }}>{initial.product_name}</div>}
      {!editing && product && (
        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
          {t('sealed.selected')}: <strong style={{ color: 'var(--text-strong)' }}>{product.name}</strong>
        </div>
      )}
      {(editing ? initial.product_name : product?.name) && (
        <SealedTemplateEditor
          productId={editing ? initial.product_id : product?.product_id}
          productName={editing ? initial.product_name : product?.name}
          game={game}
          showToast={showToast}
        />
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem' }}>
        <div className="form-group">
          <label>{t('sealed.store')}</label>
          <input className="input-control" value={store} onChange={(e) => setStore(e.target.value)} placeholder={t('sealed.storePlaceholder')} />
        </div>
        <div className="form-group">
          <label>{t('sealed.purchaseDate')}</label>
          <input type="date" className="input-control" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} />
        </div>
        <div className="form-group">
          <label>{t('sealed.quantity')}</label>
          <input type="number" min="1" max="1000" className="input-control" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </div>
        <div className="form-group">
          <label>{t('sealed.unitPrice')}</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            {symbol}
            <input type="number" step="0.01" min="0" className="input-control" style={{ minWidth: 0 }} value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} placeholder="0.00" />
          </div>
        </div>
        <div className="form-group">
          <label>{t('sealed.marketValuePerUnit')}</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            {symbol}
            <input type="number" step="0.01" min="0" className="input-control" style={{ minWidth: 0 }} value={shownMarketValue}
              onChange={(e) => { setMarketValue(e.target.value); setMarketValueChanged(true); }} placeholder="0.00" />
          </div>
          {catalogValue && (
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{t('sealed.valueFromCatalog', { price: catalogValue.text })}</div>
          )}
        </div>
      </div>
      <div className="form-group">
        <label>{t('sealed.contentsNote')}</label>
        <input className="input-control" value={contentsNote} onChange={(e) => setContentsNote(e.target.value)} placeholder={t('sealed.contentsNotePlaceholder')} />
      </div>
      <div className="form-group">
        <label>{t('sealed.notes')}</label>
        <textarea className="input-control" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', color: 'var(--text-strong)' }}>
        <input type="checkbox" checked={availableToAll} onChange={e => setAvailableToAll(e.target.checked)} />
        <span>
          <strong>{t('sealed.availableToAll')}</strong>
          <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
            {t('sealed.availableToAllHint')}
          </span>
        </span>
      </label>
      <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
          {t(editing ? 'common.save' : 'sealed.addPurchase')}
        </button>
      </div>
    </div>
  );
}
