import { useState } from 'react';
import { X } from 'lucide-react';
import Modal from '../Modal';
import ShareMethod from './ShareMethod';
import { linkableCardsUrl } from '../../utils/sealedQueries';
import { fetchJson } from '../../utils/request';
import { useApi } from '../../utils/useApi';
import { useT } from '../../utils/i18n';

// Loose match on a product's set against a card's own ('SV: Scarlet & Violet 151' and
// 'Scarlet & Violet 151'): punctuation and case stripped, either containing the other.
const normSet = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const setsMatch = (a, b) => {
  const na = normSet(a), nb = normSet(b);
  return !!na && !!nb && (na === nb || na.includes(nb) || nb.includes(na));
};

// Say which cards you already have came out of this unit: those added last, of its game,
// and of its set where any are. What the unit cost is shared out over them.
export default function LinkCards({ purchase, unit, version, onClose, onLinked, showToast }) {
  const { t } = useT();
  const url = linkableCardsUrl(purchase.game);
  const { data, error } = useApi(url, async ({ signal }) => {
    const rows = (await fetchJson(url, { signal })).data;
    return (Array.isArray(rows) ? rows : []).filter(c => !c.sealed_unit_id && c.game === purchase.game)
      .sort((a, b) => new Date(b.added_at) - new Date(a.added_at));
  }, { deps: [version] });
  const [picked, setPicked] = useState([]);
  const [typed, setTyped] = useState('');

  const cards = data || [];
  const sameSet = purchase.set_name ? cards.filter(c => setsMatch(c.set_name, purchase.set_name)) : [];
  const query = typed.trim().toLowerCase();
  const list = query ? cards.filter(c => `${c.name} ${c.set_name} ${c.number}`.toLowerCase().includes(query)) : sameSet.length ? sameSet : cards;
  const toggle = (id) => setPicked(now => (now.includes(id) ? now.filter(x => x !== id) : [...now, id]));

  return (
    <Modal onClose={onClose} labelledBy="sealed-link" className="add-sheet sealed-sheet">
      <div className="add-sheet-head">
        <h2 id="sealed-link">{t('sealed.linkCards')}</h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      <input type="search" className="input-control" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('sealed.cardSearchPlaceholder')} aria-label={t('sealed.cardSearchPlaceholder')} />
      {error && <p className="home-note" role="alert">{t('sealed.errLoadCards')}</p>}
      {!data && !error && <p className="home-note" role="status">{t('common.loading')}</p>}
      {data && !list.length && <p className="home-note">{t('sealed.noRecentCards')}</p>}
      <div className="sealed-choose">
        {list.map(c => (
          <label key={c.entry_id} className="sealed-check">
            <input type="checkbox" checked={picked.includes(c.entry_id)} onChange={() => toggle(c.entry_id)} />
            <span>{c.name} <small>{c.set_name}</small></span>
          </label>
        ))}
      </div>
      <ShareMethod entryIds={picked} unit={unit} price={purchase.unit_price} label={t('sealed.addCards', { count: picked.length })} onDone={onLinked} showToast={showToast} />
    </Modal>
  );
}
