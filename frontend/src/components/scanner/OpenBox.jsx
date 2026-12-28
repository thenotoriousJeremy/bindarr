import { useState } from 'react';
import { X } from 'lucide-react';
import Modal from '../Modal';
import { currencySymbol, priceText } from '../../utils/formatPrice';
import { LEGACY_GAME } from '../../utils/games';
import { loadStoredUser } from '../../utils/storedUser';
import { setOpeningUnit } from '../../utils/openingUnit';
import { fetchJson, sendJson } from '../../utils/request';
import { useApi } from '../../utils/useApi';
import { failureText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';

const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, this day here

// "Open a box" in the scanner: a new one with what it cost, or a sealed one already
// owned. It is recorded as a sealed product and opened, and what is scanned from then
// on shares its price (utils/openingUnit.js).
export default function OpenBox({ game, onClose, showToast }) {
  const { t } = useT();
  const { data } = useApi('/api/sealed/units?opened=0');
  const units = (data?.units || []).filter(u => (u.game || LEGACY_GAME) === game);
  const [picked, setPicked] = useState('');
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const unit = units.find(u => String(u.id) === picked) || null;
  // Only the buyer says what a box cost.
  const asksPrice = !unit || (unit.unit_price == null && unit.buyer_username === (loadStoredUser()?.collection_of || loadStoredUser())?.username);

  const start = async (e) => {
    e.preventDefault();
    if (busy) return;
    const paid = asksPrice ? parseFloat(price) : unit.unit_price;
    if (asksPrice && !(paid >= 0)) { showToast(t('box.errPrice'), { error: true }); return; }
    setBusy(true);
    try {
      let id = unit?.id;
      const productName = unit?.product_name || name.trim() || t('box.defaultName');
      if (!unit) {
        const { data: made } = await sendJson('/api/sealed/purchases', 'POST', { product_name: productName, game, unit_price: paid, purchase_date: today() });
        id = (await fetchJson(`/api/sealed/purchases/${made.purchase.id}`)).data.units[0].id;
      } else if (asksPrice) {
        await sendJson(`/api/sealed/purchases/${unit.purchase_id}`, 'PUT', { unit_price: paid });
      }
      await sendJson(`/api/sealed/units/${id}/open`, 'PUT', { opened: true });
      setOpeningUnit({ id, name: productName, game, price: paid });
      onClose();
    } catch (err) {
      showToast(failureText(t, err, 'common.errSave'), { error: true });
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} labelledBy="open-box" className="add-sheet sealed-sheet">
      <div className="add-sheet-head">
        <h2 id="open-box">{t('box.open')}</h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      <form className="open-box" onSubmit={start}>
        {units.length > 0 && (
          <label className="add-field">
            <span>{t('box.which')}</span>
            <select className="select-control" value={picked} onChange={(e) => setPicked(e.target.value)}>
              <option value="">{t('box.new')}</option>
              {units.map(u => (
                <option key={u.id} value={u.id}>
                  {[u.product_name, t('sealed.unitLabel', { n: u.unit_number }), u.unit_price != null && priceText(u.unit_price)].filter(Boolean).join(' · ')}
                </option>
              ))}
            </select>
          </label>
        )}
        {!unit && (
          <label className="add-field">
            <span>{t('box.name')}</span>
            <input className="input-control" value={name} placeholder={t('box.defaultName')} maxLength={200} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        {asksPrice && (
          <label className="add-field">
            <span>{t('panel.paid')}</span>
            <span className="copy-money">
              <i aria-hidden="true">{currencySymbol()}</i>
              <input className="input-control" type="number" inputMode="decimal" step="0.01" min="0" required value={price} placeholder="0.00" onChange={(e) => setPrice(e.target.value)} />
            </span>
          </label>
        )}
        <p className="home-note">{t('box.how')}</p>
        <button type="submit" className="btn btn-primary" disabled={busy || !data}>{t('box.start')}</button>
      </form>
    </Modal>
  );
}
