import { X } from 'lucide-react';
import Modal from '../Modal';
import { formatPrice } from '../../utils/formatPrice';
import { useT } from '../../utils/i18n';

// Which opened box or pack the chosen cards came out of. What it cost is then shared out
// among all the cards from it.
export default function FromPack({ units, count, onPick, onClose }) {
  const { t } = useT();
  return (
    <Modal onClose={onClose} labelledBy="from-pack" overlayClassName="modal-overlay modal-overlay--sheet" className="glass-panel cards-dialog">
      <div className="add-sheet-head">
        <h2 id="from-pack">{t('pick.whichPack', { count })}</h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      <p>{t('pick.packHint')}</p>
      <ul className="pick-packs">
        {units.map(u => (
          <li key={u.id}>
            <button type="button" onClick={() => onPick(u.id)}>
              <b>{u.product_name}</b>
              <span>{[
                u.unit_price != null && formatPrice(u.unit_price), u.store,
                u.expected_cards != null && t('sealed.linkedOfExpected', { linked: u.linked_cards, expected: u.expected_cards }),
              ].filter(Boolean).join(' · ')}</span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
