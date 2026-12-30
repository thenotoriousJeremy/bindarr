import { useState, useEffect, useRef } from 'react';
import { Gift, Minus, Plus, Square, Trash2 } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { LatestRequest, fetchJson, isAbortError, sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import SealedCatalogPicker from '../SealedCatalogPicker';

// What is in one of a product: cards that are always there (a promo, an oversized card;
// not a whole deck, since the number multiplies one card) and products inside it (a deck
// or a pack is its own sealed product, opened later). One list per product, shared by
// everybody on the server. `seen` is what the buyer was shown of another member's list
// when they saved the purchase: opening one adds that, so that is what is shown.
// `onShown` is told which version of the list is on screen, for the purchase being saved.
// `readOnly` shows the list without the means to change it.
export default function Contents({ productId, productName, game, seen = null, readOnly = false, showToast, onSaved, onShown }) {
  const { t } = useT();
  const [components, setComponents] = useState([]);
  const [expectedCards, setExpectedCards] = useState('');
  const [expectedCardsEdited, setExpectedCardsEdited] = useState(false);
  const [existingId, setExistingId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [cardQuery, setCardQuery] = useState('');
  const [cardSet, setCardSet] = useState('');
  const [cardResults, setCardResults] = useState([]);
  const [cardPage, setCardPage] = useState(1);
  const [cardHasMore, setCardHasMore] = useState(false);
  const [cardSearchBusy, setCardSearchBusy] = useState(false);
  const [adding, setAdding] = useState(null); // null, or '', 'card' or 'product'
  const [dirty, setDirty] = useState(false);
  // Cards-per-pack already entered on other recipes, keyed by product,
  // so a repeated component (e.g. the same booster pack) starts pre-filled.
  const [knownCounts, setKnownCounts] = useState({ byId: {}, byName: {} });

  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  const seenRef = useRef(seen);
  seenRef.current = seen;
  useEffect(() => {
    onShownRef.current?.(null);
    if (!productName) { setLoading(false); return; }
    setLoading(true);
    setExistingId(null);
    setExpectedCards('');
    setExpectedCardsEdited(false);
    setComponents([]);
    setDirty(false);
    const params = new URLSearchParams({ product_name: productName, game: game || 'pokemon' });
    if (productId) params.set('product_id', productId);
    // Only the product still picked: an answer for the one picked before is
    // dropped, and a failed lookup leaves the cleared form rather than being
    // read as a recipe.
    let cancelled = false;
    fetchJson(`/api/sealed/templates/match?${params}`)
      .then(({ data: d }) => {
        if (cancelled) return;
        if (d && d.template) {
          setExistingId(d.template.id);
          setExpectedCards(d.template.expected_cards ?? '');
          setExpectedCardsEdited(false);
          onShownRef.current?.(d.template.version || null);
          setComponents((seenRef.current || d.template.components).map(c => ({
            ...c,
            label: c.component_type === 'card' ? (c.card_id || '') : c.product_name,
          })));
        } else {
          setExistingId(null);
          setExpectedCards('');
          setExpectedCardsEdited(false);
          setComponents([]);
        }
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [productId, productName, game]);

  const loadKnownCounts = () => {
    fetchJson('/api/sealed/templates')
      .then(({ data: d }) => {
        const byId = {}; const byName = {};
        for (const tpl of d?.templates || []) {
          for (const c of tpl.components || []) {
            if (c.component_type !== 'product' || c.expected_cards == null || c.expected_cards === '') continue;
            if (c.product_id) byId[c.product_id] = c.expected_cards;
            if (c.product_name) byName[c.product_name.toLowerCase()] = c.expected_cards;
          }
        }
        for (const tpl of d?.templates || []) {
          if (tpl.expected_cards == null) continue;
          if (tpl.product_id) byId[tpl.product_id] = tpl.expected_cards;
          if (tpl.product_name) byName[tpl.product_name.toLowerCase()] = tpl.expected_cards;
        }
        setKnownCounts({ byId, byName });
      })
      .catch(() => {});
  };
  useEffect(() => { loadKnownCounts(); }, []);

  useEffect(() => {
    if (loading || existingId || expectedCardsEdited || expectedCards !== '') return;
    const name = String(productName || '').toLowerCase();
    const suggested = (productId != null ? knownCounts.byId[productId] : null)
      ?? knownCounts.byName[name];
    if (suggested != null && suggested !== '') { setExpectedCards(suggested); setDirty(true); }
  }, [loading, existingId, expectedCardsEdited, expectedCards, knownCounts, productId, productName]);

  // Enter can start a search while one is running: only the newest answers.
  const cardSearchReq = useRef(null);
  if (!cardSearchReq.current) cardSearchReq.current = new LatestRequest();
  useEffect(() => () => cardSearchReq.current.cancel(), []);

  const searchCards = async (page = 1) => {
    if (!cardQuery.trim() && !cardSet.trim()) { cardSearchReq.current.cancel(); setCardResults([]); return; }
    const req = cardSearchReq.current.begin();
    setCardSearchBusy(true);
    try {
      const params = new URLSearchParams({ game: game || 'pokemon', scope: 'database', limit: '60', page: String(page) });
      if (cardQuery.trim()) params.set('name', cardQuery.trim());
      if (cardSet.trim()) params.set('set', cardSet.trim());
      const { data } = await fetchJson(`/api/search?${params}`, { signal: req.signal });
      if (!req.isLatest()) return;
      const results = Array.isArray(data) ? data : [];
      setCardResults(current => page === 1 ? results : [...current, ...results]);
      setCardPage(page);
      setCardHasMore(results.length === 60);
    } catch (err) {
      if (isAbortError(err) || !req.isLatest()) return;
      showToast?.(t('finder.noAnswer'), { error: true });
    } finally {
      if (req.isLatest()) setCardSearchBusy(false);
    }
  };

  const addCard = (card) => {
    setComponents(c => [...c, { component_type: 'card', quantity: 1, card_id: card.id, label: card.name }]);
    setCardQuery(''); setCardSet(''); setCardResults([]); setAdding(null); setDirty(true);
  };

  // Saved recipes first, then anything already entered in this unsaved recipe.
  const lookupCount = (product) => {
    const lowerName = String(product.name || '').toLowerCase();
    const saved = knownCounts.byId[product.product_id] ?? knownCounts.byName[lowerName];
    if (saved != null) return saved;
    const sibling = components.find(c => c.component_type === 'product' && c.expected_cards !== '' && c.expected_cards != null
      && ((product.product_id && c.product_id === product.product_id) || String(c.product_name || '').toLowerCase() === lowerName));
    return sibling ? sibling.expected_cards : '';
  };

  const addProduct = (product) => {
    setComponents(c => [...c, {
      component_type: 'product', quantity: 1,
      product_id: product.product_id || null, product_name: product.name, sealed_type: product.sealed_type || null, game,
      expected_cards: lookupCount(product),
      label: product.name,
    }]);
    setAdding(null);
    setDirty(true);
  };

  const updateQuantity = (idx, qty) => { setComponents(c => c.map((x, i) => i === idx ? { ...x, quantity: qty === '' ? '' : Math.max(1, parseInt(qty, 10) || 1) } : x)); setDirty(true); };
  const removeComponent = (idx) => { setComponents(c => c.filter((_, i) => i !== idx)); setDirty(true); };

  const save = async () => {
    if (components.length === 0 && (expectedCards === '' || expectedCards == null)) {
      showToast?.(t('sealed.errNoComponents'), { error: true }); return;
    }
    setSaving(true);
    try {
      const { data } = await sendJson('/api/sealed/templates', 'POST', {
        product_id: productId || null,
        product_name: productName,
        game,
        expected_cards: expectedCards === '' ? null : expectedCards,
        components: components.map(c => ({ ...c, quantity: Math.max(1, parseInt(c.quantity, 10) || 1) })),
      });
      setExistingId(data.template.id);
      setDirty(false);
      showToast?.(t('common.saved'));
      loadKnownCounts();
      onSaved?.();
    } catch (err) {
      showToast?.(failureText(t, err, 'common.errSave'), { error: true });
    } finally {
      setSaving(false);
    }
  };

  if (loading) return null;

  if (readOnly) {
    if (!components.length) return null;
    return (
      <div className="sealed-contents">
        <h3>{t('sealed.contents')}</h3>
        <p className="home-note">{t('sealed.contentsHint')}</p>
        <ul>
          {components.map((c, i) => (
            <li key={i}>
              <span className="sealed-picture" aria-hidden="true">{c.component_type === 'card' ? <Square size={18} /> : <Gift size={18} />}</span>
              <span className="sealed-part"><b>{c.quantity}× {c.label}</b></span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const setComponent = (i, patch) => {
    setComponents(rows => rows.map((row, index) => (index === i ? { ...row, ...patch } : row)));
    setDirty(true);
  };

  return (
    <div className="sealed-contents">
      <h3>{t('sealed.contents')}</h3>
      <p className="home-note">{t('sealed.contentsHint')}</p>
      {components.length > 0 && (
        <ul>
          {components.map((c, i) => (
            <li key={i}>
              <span className="sealed-picture" aria-hidden="true">{c.component_type === 'card' ? <Square size={18} /> : <Gift size={18} />}</span>
              <span className="sealed-part">
                <b>{c.label}</b>
                {c.component_type === 'product' ? (
                  <label>
                    <input type="number" min="0" step="1" className="input-control" value={c.expected_cards ?? ''} placeholder="?"
                      onChange={e => setComponent(i, { expected_cards: e.target.value })} />
                    {t('sealed.cardsEach')}
                  </label>
                ) : <small>{t('sealed.componentCard')}</small>}
              </span>
              <span className="sealed-stepper">
                <button type="button" onClick={() => updateQuantity(i, Math.max(1, (Number(c.quantity) || 1) - 1))} disabled={Number(c.quantity) <= 1} aria-label={t('addFlow.removeOne', { name: c.label })}><Minus size={14} aria-hidden="true" /></button>
                <input type="number" min="1" max="1000" value={c.quantity} aria-label={t('sealed.howMany', { name: c.label })}
                  onChange={(e) => updateQuantity(i, e.target.value)} onBlur={() => c.quantity === '' && updateQuantity(i, '1')} />
                <button type="button" onClick={() => updateQuantity(i, (Number(c.quantity) || 1) + 1)} aria-label={t('finder.addOneMore', { name: c.label })}><Plus size={14} aria-hidden="true" /></button>
              </span>
              <button type="button" className="finder-tool" onClick={() => removeComponent(i)} title={t('common.delete')} aria-label={`${t('common.delete')}: ${c.label}`}>
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="sealed-total" title={t('sealed.recipeCardsPerUnitHint')}>
        <span>{t('sealed.expectedCards')}</span>
        <input type="number" min="0" step="1" className="input-control" value={expectedCards} placeholder={t('sealed.perUnitHint')}
          onChange={event => { setExpectedCards(event.target.value); setExpectedCardsEdited(true); setDirty(true); }} />
      </label>

      <div className="sealed-contents-foot">
        <button type="button" className="finder-link" aria-expanded={adding !== null} onClick={() => setAdding(adding === null ? '' : null)}>
          <Plus size={15} aria-hidden="true" /> {t('sealed.addPart')}
        </button>
        <small>{t('sealed.everyone')}</small>
      </div>
      {adding !== null && (
        <div className="finder-chips">
          <button type="button" className="finder-chip" aria-pressed={adding === 'card'} onClick={() => setAdding('card')}>{t('sealed.addCardComponent')}</button>
          <button type="button" className="finder-chip" aria-pressed={adding === 'product'} onClick={() => setAdding('product')}>{t('sealed.colProduct')}</button>
        </div>
      )}

      {adding === 'card' && (
        <div className="sealed-card-search">
          <div>
            <input className="input-control" value={cardQuery} onChange={(e) => setCardQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); searchCards(1); } }}
              placeholder={t('deck.findCard')} aria-label={t('deck.findCard')} />
            <input className="input-control" value={cardSet} onChange={(e) => setCardSet(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); searchCards(1); } }}
              placeholder={t('filter.field.set_id')} aria-label={t('filter.field.set_id')} />
            <button type="button" className="btn btn-secondary" disabled={cardSearchBusy} onClick={() => searchCards(1)}>{t('common.search')}</button>
          </div>
          {(cardResults.length > 0 || cardHasMore) && (
            <div className="sealed-choose">
              {cardResults.map(card => (
                <button type="button" key={card.id} onClick={() => addCard(card)}>
                  {card.name} <small>{card.set_name}</small>
                </button>
              ))}
              {cardHasMore && (
                <button type="button" className="finder-link" disabled={cardSearchBusy} onClick={() => searchCards(cardPage + 1)}>
                  {cardSearchBusy ? t('common.loading') : t('find.more')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {adding === 'product' && <SealedCatalogPicker game={game} onPick={addProduct} confirmManual />}

      {dirty && (
        <button type="button" className="btn btn-primary" disabled={saving} onClick={save}>{t('common.save')}</button>
      )}
    </div>
  );
}
