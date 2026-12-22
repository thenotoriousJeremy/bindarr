import { useState, useEffect, useRef } from 'react';
import { LatestRequest, fetchJson, isAbortError } from '../../utils/request';
import { useT } from '../../utils/i18n';

// The card popup opened from a pocket, a slot or the overview.
export default function useCardPopup({ showToast }) {
  const { t } = useT();
  const [inspectorCard, setInspectorCard] = useState(null);

  // Storage holds slim rows; the popup edits every field (notes, cert, purchase
  // price), so it opens on the full row, fetched by id. A stacked pocket keeps
  // its own quantity and member ids, which are the stack's, not the one row's.
  const inspectorReq = useRef(null);
  if (!inspectorReq.current) inspectorReq.current = new LatestRequest();
  useEffect(() => () => inspectorReq.current.cancel(), []);
  const openInspector = async (card) => {
    const req = inspectorReq.current.begin();
    try {
      const { data: full } = await fetchJson(`/api/collection/${encodeURIComponent(card.entry_id)}`, { signal: req.signal });
      if (!req.isLatest()) return;
      setInspectorCard({ ...card, ...full, quantity: card.quantity, ...(card.member_ids ? { member_ids: card.member_ids } : {}) });
    } catch (err) {
      if (isAbortError(err) || !req.isLatest()) return;
      console.error(err);
      showToast(t('collection.errOpenCard'));
    }
  };

  return {
  inspectorCard, setInspectorCard, openInspector,
  };
}
