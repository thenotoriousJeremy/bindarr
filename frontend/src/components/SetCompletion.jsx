import { memo, useState, useEffect, useCallback, useRef } from 'react';
import { Search, RefreshCw, ShoppingCart, Minus, Plus, CopyPlus } from 'lucide-react';
import CardImage from './CardImage';
import CardImageZoom from './CardImageZoom';
import AddToListSelect from './AddToListSelect';
import WishlistHeart, { AddSelectedToWishlist } from './WishlistHeart';
import UnpublishedSetsNotice from './UnpublishedSetsNotice';
import SelectionBar, { BarDivider } from './SelectionBar';
import { useT } from '../utils/i18n';
import { useShownTrigger } from '../utils/useShownTrigger';
import { onActivateKey } from '../utils/a11y';
import { priceText } from '../utils/formatPrice';
import { useFx } from '../utils/useFx';
import { totalPrices } from '../utils/convertPrice';
import { GAMES, defaultGame, gameOptions, showGamePicker, hasFeature } from '../utils/games';
import { getLanguagesForGame, displayName, langName } from '../utils/languages';
import { getPrintingBadgeLabel, getPrintingBadgeStyle } from '../utils/cardPrinting';
import { printingLabel } from '../utils/cardOptions';
import { filterCards, isComplete, purchaseList, valueParts, defaultFinish, adjustOwned, addsFor, bulkAddBatches } from '../utils/setCompletion';
import { sendJson } from '../utils/request';
import { apiErrorText } from '../utils/apiError';
import { undoToast } from '../utils/undo';
import { buildMassEntry, massEntryPage } from '../utils/tcgMassEntryUrl';
import { useTabParam, setTabParam } from '../utils/router';
import { setParam, parseSetParam } from '../utils/routes';

// Every game's set-id prefix ('mtg-', 'yugioh-'...), stripped for display. From the
// registry, so a new game's codes do not show up with the prefix on screen.
const SET_PREFIX_RE = new RegExp(`^(?:${GAMES.map(g => g.setIdPrefix).filter(Boolean).map(p => p.replace(/[^a-z0-9]/gi, '')).join('|')})-`);
// A set's code as people know it. A custom set has none: its id is made from its name.
const shownSetCode = (id) => (String(id || '').startsWith('custom-') ? '' : String(id || '').replace(SET_PREFIX_RE, '').toUpperCase());

const BAR_BUTTON = { fontSize: '0.72rem', padding: '0.3rem 0.6rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' };
// Cards per bulk-add request from the selection bar (see addMany).
const BULK_BATCH = 50;
const STEP_COUNT = { minWidth: '1.3rem', textAlign: 'center', fontSize: '0.72rem', fontWeight: 800, color: 'var(--text-strong)' };

// A − or + under a card or one of its finishes. It sits inside the card's own
// button, so its clicks and keys stop here and never open the card underneath.
function StepButton({ label, onPress, disabled = false, children }) {
  return (
    <button type="button" className="btn btn-secondary" disabled={disabled} aria-label={label} title={label}
      onClick={(e) => { e.stopPropagation(); onPress(); }}
      onKeyDown={(e) => e.stopPropagation()}
      style={{ width: '24px', height: '24px', padding: 0, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
      {children}
    </button>
  );
}

// Every card in one set, owned or not (GET /api/set-completion). Shown as
// Collection's Browse view: pick a game and a set, see every card in it.
//
// Owned cards are in full colour with the number of copies; missing ones are
// greyed out with their price, so the gaps in a binder can be read at a glance.
// The heart on each card puts it on the default Wishlist; Select picks several
// (or every missing one) for the Wishlist or any other list, or the collection.
// The −/+ under a card (under each finish in the variant view) take a copy out or
// put one in: a checklist to tick off a pile of cards against.
// The counting is the server's: this view only switches between its two answers
// (cards, or every printing of every card for a Pokémon master set) and filters.
//
// `focusSet` ({ setId, game?, lang? }) is how the dashboard's set-progress list
// opens a set here; a new object each time, so the same set can be reopened.
// `onUpdate` tells the other tabs the collection changed.
function SetCompletion({ active = true, focusSet, statsTrigger, showToast, onUpdate }) {
  const { t } = useT();
  // Ownership is re-read when cards change elsewhere, but only once this tab is
  // shown: a hidden Browse tab does not refetch on every scan.
  const shownTrigger = useShownTrigger(statsTrigger, active);
  const { fx, currency: displayCurrency, show: showPrice } = useFx();
  const [game, setGame] = useState(() => defaultGame());
  const [lang, setLang] = useState('en');
  const [sets, setSets] = useState([]);
  const [mySets, setMySets] = useState([]);
  const [query, setQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [target, setTarget] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [show, setShow] = useState('all');
  const [variants, setVariants] = useState(false);
  const [zoom, setZoom] = useState(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const seq = useRef(0);

  // A selection belongs to the set it was made in.
  const setKey = target ? `${target.game}/${target.set}/${target.lang}` : '';
  const [selectionKey, setSelectionKey] = useState(setKey);
  if (setKey !== selectionKey) {
    setSelectionKey(setKey);
    setSelected(new Set());
  }
  const exitSelect = () => { setSelectMode(false); setSelected(new Set()); };
  const toggleSelected = (id) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  useEffect(() => {
    if (focusSet && focusSet.setId) {
      setTarget({ set: focusSet.setId, game: focusSet.game || null, lang: focusSet.lang || null });
    }
  }, [focusSet]);

  // The open set is in the URL (/sets/:game/:set[/:lang]), so a reload or a link
  // reopens it and Back returns to the set before. A dashboard link may not name
  // the game; the URL is written once the answer does.
  const routeParam = useTabParam('sets');
  const shownGame = (target && target.game) || (data && data.game) || null;
  const shownLang = (target && target.lang) || (data && data.lang) || null;
  const shownParam = target ? setParam({ game: shownGame, set: target.set, lang: shownLang }) : null;
  const prevTargetRef = useRef(null);
  useEffect(() => {
    const route = parseSetParam(routeParam);
    if (route) {
      if (routeParam === shownParam || (target && target.set === route.set && !shownGame)) return;
      setGame(route.game);
      setLang(route.lang);
      setTarget({ set: route.set, game: route.game, lang: route.lang });
      setShow('all');
    } else if (target) {
      setTarget(null);
      setData(null);
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the URL only
  }, [routeParam]);
  useEffect(() => {
    const prev = prevTargetRef.current;
    prevTargetRef.current = target;
    if (target) {
      // Opening the first set from the bare tab replaces it; a set after a set is
      // a new step for Back.
      if (shownParam && shownParam !== routeParam) setTabParam('sets', shownParam, { replace: routeParam == null });
    } else if (prev && routeParam != null) {
      setTabParam('sets', null, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- writes the URL when the view changes
  }, [target, shownParam]);

  // The game's whole set list, for the picker. Per language for Pokémon: Japan
  // has sets the West never sees.
  useEffect(() => {
    let cancelled = false;
    setSets([]);
    fetch(`/api/sets?game=${game}&lang=${encodeURIComponent(lang)}`)
      .then(r => (r.ok ? r.json() : []))
      .then(rows => { if (!cancelled) setSets(Array.isArray(rows) ? rows.filter(s => !s.game || s.game === game) : []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [game, lang]);

  // Sets the user owns cards from, most-collected first.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/set-completion/sets?game=${game}`)
      .then(r => (r.ok ? r.json() : []))
      .then(rows => { if (!cancelled) setMySets(Array.isArray(rows) ? rows : []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [game, shownTrigger]);

  const load = useCallback(async (tgt, { refresh = false } = {}) => {
    if (!tgt) return;
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ set: tgt.set });
    if (tgt.game) params.set('game', tgt.game);
    if (tgt.lang) params.set('lang', tgt.lang);
    if (refresh) params.set('refresh', '1');
    try {
      const res = await fetch(`/api/set-completion?${params}`);
      const body = await res.json().catch(() => ({}));
      if (mine !== seq.current) return;
      if (!res.ok) throw new Error(body.error || t('sets.errLoad'));
      setData(body);
    } catch (err) {
      if (mine !== seq.current) return;
      setError(err.message || t('sets.errLoad'));
      setData(null);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [t]);

  // Reloaded when something was added elsewhere, so the grid fills in as cards
  // are scanned (on returning to it, when it was hidden meanwhile). The listing
  // is cached server-side; only ownership is re-read.
  useEffect(() => { load(target); }, [target, shownTrigger, load]);

  // A bare dashboard link learns its game and language from the answer.
  useEffect(() => {
    if (!data) return;
    if (data.game) setGame(data.game);
    if (data.lang) setLang(data.lang);
    if (!data.summary || !data.summary.variants) setVariants(false);
  }, [data]);

  const pick = (s) => {
    setTarget({ set: s.id, game, lang: s.lang || lang });
    setQuery('');
    setPickerOpen(false);
    setShow('all');
  };

  const changeGame = (g) => {
    if (g === game) return;
    setGame(g);
    setLang('en');
    setTarget(null);
    setData(null);
    setError(null);
  };

  const changeLang = (code) => {
    setLang(code);
    setTarget(null);
    setData(null);
    setError(null);
  };

  const q = query.trim().toLowerCase();
  const hit = (...values) => !q || values.some(v => String(v || '').toLowerCase().includes(q));
  const myMatches = mySets.filter(s => hit(s.set_id, s.set_name)).slice(0, 12);
  // The set list arrives oldest first; the newest are what people are completing.
  const allMatches = sets.filter(s => hit(s.id, s.name, s.ptcgo_code)).slice(-60).reverse();

  const variantView = variants && !!(data && data.summary && data.summary.variants);
  const summary = data ? (variantView ? data.summary.variants : data.summary.cards) : null;
  const shown = data ? filterCards(data.cards, { show, variants: variantView }) : [];
  const parts = summary ? valueParts(summary.missing_value) : [];
  // One figure in the display currency when every part converts, labelled as
  // converted; otherwise the per-currency parts side by side, never summed.
  const missingTotal = totalPrices(parts.map(([currency, amount]) => ({ amount, currency })), displayCurrency, fx);
  const missingText = missingTotal.total != null
    ? priceText(missingTotal.total, missingTotal.currency)
    : parts.map(([cur, v]) => priceText(v, cur)).join(' + ');
  const missingTitle = missingTotal.converted
    ? `${t('fx.convertedTotal', { currency: missingTotal.currency, date: missingTotal.date })} · ${t('fx.subtotals', { list: parts.map(([cur, v]) => priceText(v, cur)).join(' · ') })}`
    : undefined;

  const buyMissing = () => {
    if (!data) return;
    const items = purchaseList(data.cards, { variants: variantView, setCode: data.set.tcgplayer_set_code || null });
    if (!items.length) { showToast(t('sets.nothingMissing')); return; }
    const { url, text } = buildMassEntry(items, { game: data.game, language: data.lang });
    if (url) {
      window.open(url, '_blank', 'noopener');
      return;
    }
    // Too long for a link: the list goes on the clipboard and the page opens empty.
    const copy = navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('no clipboard'));
    copy.then(() => showToast(t('massEntry.copied'))).catch(() => showToast(t('massEntry.copyFailed')));
    window.open(massEntryPage(data.game, data.lang), '_blank', 'noopener');
  };

  // Ticking cards off: −/+ and the bar's adds. Each changes the counts on screen at
  // once, and the set is read again when nothing is left in flight, so a run of
  // quick taps does not flicker back through every answer in between. A read
  // already under way when a tap lands is dropped (seq): it cannot know about it.
  // `adding` is the bar's add under way, { done, total } copies.
  const [adding, setAdding] = useState(null);
  const inFlight = useRef(0);
  const targetRef = useRef(target);
  targetRef.current = target;
  const refresh = () => { if (onUpdate) onUpdate(); else load(targetRef.current); };
  const begin = () => { inFlight.current += 1; seq.current += 1; };
  const settle = () => {
    inFlight.current -= 1;
    if (inFlight.current === 0) refresh();
  };
  const shift = (cardId, printing, delta) =>
    setData(prev => (prev ? { ...prev, cards: adjustOwned(prev.cards, cardId, printing, delta) } : prev));
  // A copy added here: Near Mint, in the set's own language.
  const newCopy = () => ({ condition: 'Near Mint', language: langName(data.lang || 'en'), game: data.game });

  const addOne = async (card, printing) => {
    if (!data) return;
    const copy = newCopy();
    shift(card.id, printing, 1);
    begin();
    try {
      await sendJson('/api/collection', 'POST', { ...copy, card_id: card.id, quantity: 1, printing, location_id: null });
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'search.errAddCard'));
    } finally {
      settle();
    }
  };

  // Which copy goes is the server's choice (POST /set-completion/remove): one in no
  // container first, then the newest. It goes to the trash, so the toast can undo it.
  const removeOne = async (card, printing) => {
    shift(card.id, printing, -1);
    begin();
    try {
      const { data: body } = await sendJson('/api/set-completion/remove', 'POST', { card_id: card.id, printing });
      showToast(
        t('addFlow.removedOne', { name: displayName(card), finish: printingLabel(t, body.printing, card.game) }),
        undoToast(body.trash_batch ? { kind: 'trash', batch: body.trash_batch } : null, { showToast, t, onDone: refresh }),
      );
    } catch (err) {
      showToast(err.body?.code === 'no_copy' ? t('addFlow.noCopyToRemove') : apiErrorText(t, err.body, 'addFlow.errRemove'));
    } finally {
      settle();
    }
  };

  // The selection bar's adds: the selected cards, or everything missing. One copy
  // each, asked about first, through the bulk add: one finish per request, and
  // few cards per request, because a card the set's listing only sketched is
  // fetched whole as it is added, and a long request is one a proxy cuts off.
  const addMany = async (mode) => {
    if (!data || adding) return;
    const adds = addsFor(data.cards, { mode, selected, variants: variantView, game: data.game });
    if (adds.length === 0) { showToast(t(mode === 'selected' ? 'search.errNoneSelected' : 'sets.nothingMissing')); return; }
    const ask = mode === 'selected' ? 'addFlow.confirmAddSelected' : (variantView ? 'addFlow.confirmAddMissingPrintings' : 'addFlow.confirmAddMissing');
    if (!window.confirm(t(ask, { count: adds.length }))) return;
    const copy = newCopy();
    setData(prev => (prev ? { ...prev, cards: adds.reduce((cards, a) => adjustOwned(cards, a.card_id, a.printing, 1), prev.cards) } : prev));
    setAdding({ done: 0, total: adds.length });
    begin();
    let done = 0;
    let added = 0;
    let failed = 0;
    let why = null;
    try {
      for (const batch of bulkAddBatches(adds, BULK_BATCH)) {
        try {
          const { data: body } = await sendJson('/api/collection/bulk-add', 'POST', { ...copy, card_ids: batch.card_ids, quantity: 1, printing: batch.printing });
          added += Number(body?.added) || 0;
          const refused = Array.isArray(body?.failed) ? body.failed : [];
          failed += refused.length;
          why = why || refused[0]?.error || null;
        } catch (err) {
          failed += batch.card_ids.length;
          why = why || apiErrorText(t, err.body, 'search.errAddCards');
        }
        done += batch.card_ids.length;
        setAdding({ done, total: adds.length });
      }
      showToast(failed
        ? t('addFlow.addedSomeFailed', { count: added, failed, error: why || t('search.errAddCards') })
        : t('addFlow.addedCopies', { count: added }));
      if (mode === 'selected' && added > 0) exitSelect();
    } finally {
      setAdding(null);
      settle();
    }
  };

  const setCodeShown = data ? shownSetCode(data.set.id) : '';
  const art = data ? (data.set.logo_url || data.set.symbol_url) : null;

  return (
    <div>
      {showGamePicker() && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '1rem' }}>
          <div className="sub-nav-tabs" style={{ margin: 0 }}>
            {gameOptions().map(g => (
              <button
                key={g.value}
                type="button"
                className={`sub-nav-tab ${game === g.value ? 'active' : ''}`}
                style={{ padding: '0.35rem 0.85rem', fontSize: '0.75rem' }}
                onClick={() => changeGame(g.value)}
              >
                {g.short}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Set picker */}
      <div className="glass-panel" style={{ marginBottom: '1.25rem', padding: '1rem 1.25rem', display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'flex-end' }}>
        <div className="form-group" style={{ marginBottom: 0, flex: '1 1 260px', position: 'relative' }}>
          <label htmlFor="set-completion-search">{t('sets.pickLabel')}</label>
          <div style={{ position: 'relative' }}>
            <input
              id="set-completion-search"
              type="text"
              className="input-control"
              autoComplete="off"
              placeholder={t('sets.pickPlaceholder')}
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPickerOpen(true); }}
              onFocus={() => setPickerOpen(true)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setPickerOpen(false); } }}
              style={{ width: '100%', paddingLeft: '2.4rem' }}
            />
            <Search size={16} style={{ position: 'absolute', left: '0.9rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          </div>
          {pickerOpen && (
            <div
              style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 30, marginTop: '0.3rem', maxHeight: '320px', overflowY: 'auto', background: 'var(--bg-secondary)', border: '1px solid var(--border-glass-hover)', borderRadius: 'var(--radius-sm)', boxShadow: 'var(--shadow-glow)' }}
            >
              {myMatches.length > 0 && <div style={{ padding: '0.45rem 0.75rem 0.2rem', fontSize: '0.68rem', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{t('sets.yourSets')}</div>}
              {myMatches.map(s => (
                <button key={`mine-${s.set_id}`} type="button" onClick={() => pick({ id: s.set_id, lang: s.lang })}
                  style={{ display: 'flex', width: '100%', gap: '0.5rem', alignItems: 'center', padding: '0.45rem 0.75rem', background: 'none', border: 'none', color: 'var(--text-primary)', cursor: 'pointer', textAlign: 'left', fontSize: '0.82rem' }}>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.set_name || s.set_id}</span>
                  <code style={{ fontSize: '0.66rem', color: 'var(--text-muted)' }}>{shownSetCode(s.set_id)}</code>
                  <span style={{ fontSize: '0.68rem', color: 'var(--type-grass)' }}>{t('sets.ownedCards', { count: s.owned })}</span>
                </button>
              ))}
              {allMatches.length > 0 && <div style={{ padding: '0.45rem 0.75rem 0.2rem', fontSize: '0.68rem', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{t('sets.allSets')}</div>}
              {allMatches.map(s => (
                <button key={`all-${s.id}`} type="button" onClick={() => pick({ id: s.id })}
                  style={{ display: 'flex', width: '100%', gap: '0.5rem', alignItems: 'center', padding: '0.45rem 0.75rem', background: 'none', border: 'none', color: 'var(--text-primary)', cursor: 'pointer', textAlign: 'left', fontSize: '0.82rem' }}>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</span>
                  <code style={{ fontSize: '0.66rem', color: 'var(--text-muted)' }}>{shownSetCode(s.id)}</code>
                  {s.release_date && <span style={{ fontSize: '0.66rem', color: 'var(--text-muted)' }}>{String(s.release_date).slice(0, 4)}</span>}
                </button>
              ))}
              {!myMatches.length && !allMatches.length && (
                <div style={{ padding: '0.75rem', fontSize: '0.78rem', color: 'var(--text-muted)' }}>{t('sets.noSetMatches')}</div>
              )}
              <button type="button" onClick={() => setPickerOpen(false)}
                style={{ width: '100%', padding: '0.4rem', background: 'var(--surface-1)', border: 'none', borderTop: '1px solid var(--border-glass)', color: 'var(--text-secondary)', fontSize: '0.72rem', cursor: 'pointer' }}>
                {t('common.close')}
              </button>
            </div>
          )}
        </div>
        {game === 'pokemon' && (
          <div className="form-group" style={{ marginBottom: 0, flex: '0 0 auto' }}>
            <label htmlFor="set-completion-lang">{t('sets.language')}</label>
            <select id="set-completion-lang" className="select-control" value={lang} onChange={(e) => changeLang(e.target.value)}>
              {getLanguagesForGame('pokemon').map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
            </select>
          </div>
        )}
      </div>
      <UnpublishedSetsNotice game={game} lang={lang} />

      {!target && !loading && (
        <div className="glass-panel" style={{ textAlign: 'center', padding: '2.5rem 1.5rem', color: 'var(--text-secondary)' }}>
          <p style={{ margin: '0 auto 1rem', maxWidth: '440px' }}>{t('sets.landingHint')}</p>
          {mySets.length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'center' }}>
              {mySets.slice(0, 12).map(s => (
                <button key={s.set_id} type="button" className="btn btn-secondary" onClick={() => pick({ id: s.set_id, lang: s.lang })}
                  style={{ fontSize: '0.78rem', padding: '0.4rem 0.8rem' }}>
                  {s.set_name || s.set_id} <span style={{ color: 'var(--text-muted)' }}>· {s.owned}</span>
                </button>
              ))}
            </div>
          ) : (
            <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: 0 }}>{t('sets.noOwnedSets')}</p>
          )}
        </div>
      )}

      {loading && !data && (
        <div style={{ textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
          <div className="spinner"></div>
          <p>{t('sets.loadingSet')}</p>
        </div>
      )}

      {error && !loading && (
        <div className="glass-panel" style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
          <p>{error}</p>
          <button type="button" className="btn btn-primary" onClick={() => load(target)} style={{ marginTop: '0.75rem' }}>{t('sets.retry')}</button>
        </div>
      )}

      {data && summary && (
        <>
          <div className="glass-panel" style={{ marginBottom: '1.25rem', padding: '1.25rem 1.5rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.9rem', flexWrap: 'wrap' }}>
              {art && (
                <img src={art} alt="" loading="lazy" style={{ height: '40px', maxWidth: '120px', objectFit: 'contain' }}
                  onError={(e) => { e.currentTarget.style.display = 'none'; }} />
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <h2 style={{ margin: 0, fontSize: '1.2rem', color: 'var(--text-strong)' }}>{data.set.name}</h2>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  {setCodeShown}{data.set.release_date ? ` · ${String(data.set.release_date).replace(/\//g, '-')}` : ''}
                </div>
              </div>
              <button type="button" className="btn btn-secondary btn-icon-only" onClick={() => load(target, { refresh: true })} disabled={loading}
                title={t('sets.refresh')} aria-label={t('sets.refresh')} style={{ width: '34px', height: '34px' }}>
                <RefreshCw size={15} />
              </button>
            </div>

            <div>
              <div className="set-progress-header">
                <span style={{ color: 'var(--text-strong)' }}>
                  {t(variantView ? 'sets.progressPrintings' : 'sets.progressCards', { owned: summary.owned, total: summary.total })}
                </span>
                <span style={{ color: 'var(--text-secondary)' }}>{summary.percent}%</span>
              </div>
              <div className="set-progress-bar-bg" style={{ height: '10px' }}>
                <div className="set-progress-bar-fill" style={{ width: `${summary.percent}%` }}></div>
              </div>
              {/* The dashboard measures against the number printed on the cards
                  (198 for Scarlet & Violet); this view lists every card, so say
                  where the difference comes from. */}
              {data.set.printed_total > 0 && data.cards.length > data.set.printed_total && (
                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.3rem' }}>
                  {t('sets.beyondPrinted', { extra: data.cards.length - data.set.printed_total, printed: data.set.printed_total })}
                </div>
              )}
            </div>

            {hasFeature(data.game, 'prices') && (
              <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{t('sets.missingValue')}: </span>
                {summary.missing === 0 ? t('sets.complete') : parts.length ? (
                  <>
                    <span style={{ color: 'var(--accent-yellow)', fontWeight: 700 }} title={missingTitle}>
                      {summary.unpriced_missing ? t('sets.atLeast', { value: missingText }) : missingText}
                    </span>
                    {summary.unpriced_missing > 0 && <span> · {t('sets.unpriced', { count: summary.unpriced_missing })}</span>}
                  </>
                ) : t('sets.valueUnknown')}
              </div>
            )}

            {data.stale && <div style={{ fontSize: '0.75rem', color: 'var(--accent-yellow)' }}>{t('sets.stale')}</div>}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
              <div className="sub-nav-tabs" style={{ margin: 0 }}>
                {[['all', 'sets.showAll'], ['owned', 'sets.showOwned'], ['missing', 'sets.showMissing']].map(([key, label]) => (
                  <button key={key} type="button" className={`sub-nav-tab ${show === key ? 'active' : ''}`}
                    style={{ padding: '0.35rem 0.85rem', fontSize: '0.75rem' }} onClick={() => setShow(key)}>
                    {t(label)}
                  </button>
                ))}
              </div>
              {data.game === 'pokemon' && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: data.summary.variants ? 'var(--text-primary)' : 'var(--text-muted)', cursor: data.summary.variants ? 'pointer' : 'not-allowed' }}
                  title={data.summary.variants ? t('sets.variantsHint') : t('sets.variantsUnavailable')}>
                  <input type="checkbox" checked={variantView} disabled={!data.summary.variants} onChange={(e) => setVariants(e.target.checked)}
                    style={{ accentColor: 'var(--type-grass)' }} />
                  {t('sets.variants')}
                </label>
              )}
              <button type="button" className={`btn ${selectMode ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}
                style={{ marginLeft: 'auto', fontSize: '0.8rem', padding: '0.45rem 0.9rem' }}>
                {t(selectMode ? 'bulk.done' : 'collection.select')}
              </button>
              {hasFeature(data.game, 'prices') && (
                <button type="button" className="btn btn-primary" onClick={buyMissing} disabled={summary.missing === 0}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', padding: '0.45rem 0.9rem' }}>
                  <ShoppingCart size={14} />
                  {t('sets.buyMissing')}
                </button>
              )}
            </div>
          </div>

          {selectMode && (
            <SelectionBar
              count={selected.size}
              total={shown.length}
              onSelectAll={() => setSelected(new Set(shown.map(c => c.id)))}
              onClear={() => setSelected(new Set())}
              selectExtras={(
                <button type="button" className="btn btn-secondary" style={{ fontSize: '0.72rem', padding: '0.3rem 0.6rem' }} disabled={summary.missing === 0}
                  onClick={() => setSelected(new Set(data.cards.filter(c => !isComplete(c, variantView)).map(c => c.id)))}>{t('sets.selectMissing')}</button>
              )}
            >
              <BarDivider />
              <button type="button" className="btn btn-primary" style={BAR_BUTTON} disabled={selected.size === 0 || !!adding}
                onClick={() => addMany('selected')}>
                <Plus size={13} /> {t('addFlow.addSelected', { count: selected.size })}
              </button>
              <button type="button" className="btn btn-secondary" style={BAR_BUTTON} disabled={summary.missing === 0 || !!adding}
                onClick={() => addMany('missing')} title={t(variantView ? 'addFlow.addAllMissingPrintingsHint' : 'addFlow.addAllMissingHint')}>
                <CopyPlus size={13} /> {t('addFlow.addAllMissing')}
              </button>
              {adding && (
                <span role="status" style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                  {t('addFlow.addingProgress', { done: adding.done, total: adding.total })}
                </span>
              )}
              <AddSelectedToWishlist cardIds={() => [...selected]} showToast={showToast} disabled={selected.size === 0}
                onDone={exitSelect} style={{ fontSize: '0.72rem', padding: '0.3rem 0.6rem' }} />
              <AddToListSelect cardIds={() => [...selected]} game={data.game} showToast={showToast} disabled={selected.size === 0}
                style={{ fontSize: '0.72rem', maxWidth: '160px', padding: '0.3rem 0.4rem' }} />
            </SelectionBar>
          )}

          {shown.length === 0 ? (
            <div className="glass-panel" style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '2rem 1rem' }}>{t('sets.noCardsShown')}</div>
          ) : (
            <div className="card-grid">
              {shown.map(card => {
                const done = isComplete(card, variantView);
                const have = card.owned > 0;
                const isSelected = selectMode && selected.has(card.id);
                const activate = () => (selectMode ? toggleSelected(card.id) : setZoom(card));
                return (
                  <div key={card.id} className="tcg-card" role="button" tabIndex={0} onClick={activate} onKeyDown={onActivateKey(activate)}
                    aria-pressed={selectMode ? isSelected : undefined} title={card.number ? `${displayName(card)} #${card.number}` : displayName(card)}>
                    <div className="tcg-card-inner" style={{ ...(done ? {} : { borderStyle: 'dashed' }), ...(isSelected ? { outline: '3px solid var(--accent-red)', outlineOffset: '2px' } : {}) }}>
                      <CardImage card={card} game={data.game} className="tcg-card-image" loading="lazy" draggable={false}
                        style={have ? undefined : { filter: 'grayscale(1)', opacity: 0.4 }} />
                      {have && <div className="tcg-card-quantity-tag">x{card.owned}</div>}
                      {selectMode ? (
                        <div aria-hidden="true" className={`select-check${isSelected ? ' on' : ''}`}>{isSelected ? '✓' : ''}</div>
                      ) : (
                        // The one heart: on the Wishlist or not, and one tap to switch.
                        <WishlistHeart card={{ ...card, name: displayName(card) }} showToast={showToast} corner="bottom" />
                      )}
                    </div>
                    <div className="tcg-card-info">
                      <div className="tcg-card-name" style={have ? undefined : { color: 'var(--text-secondary)' }}>{displayName(card)}</div>
                      <div className="tcg-card-meta">
                        <span>{card.number ? `#${card.number}` : ''}</span>
                        {!done && card.price != null && <span className="tcg-card-price">{showPrice(card.price, card.price_currency).text}</span>}
                      </div>
                      {variantView && card.variants.length > 0 ? (
                        // One badge per finish; outside Select, each with its own −/+, so
                        // a reverse holo goes in without touching the normal's count.
                        <div style={{ display: 'flex', flexDirection: selectMode ? 'row' : 'column', flexWrap: 'wrap', gap: '3px', marginTop: '0.2rem' }}>
                          {card.variants.map(v => {
                            const finish = printingLabel(t, v.printing, card.game);
                            const badge = (
                              <span title={`${finish}${v.owned ? ` × ${v.owned}` : ''}`}
                                style={{
                                  fontSize: '0.55rem', fontWeight: 800, padding: '1px 4px', borderRadius: '3px',
                                  ...(v.owned > 0
                                    ? getPrintingBadgeStyle(v.printing)
                                    : { background: 'transparent', color: 'var(--text-muted)', border: '1px dashed var(--border-glass-hover)' }),
                                }}>
                                {getPrintingBadgeLabel(v.printing, t) || t('sets.normalBadge')}
                              </span>
                            );
                            if (selectMode) return <span key={v.printing}>{badge}</span>;
                            return (
                              <div key={v.printing} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                {badge}
                                <span style={{ flex: 1 }} />
                                <StepButton label={t('addFlow.removeOneFinish', { name: displayName(card), finish })} disabled={!(v.owned > 0)}
                                  onPress={() => removeOne(card, v.printing)}>
                                  <Minus size={11} />
                                </StepButton>
                                <span style={STEP_COUNT}>{v.owned}</span>
                                <StepButton label={t('addFlow.addOne', { name: displayName(card), finish })} onPress={() => addOne(card, v.printing)}>
                                  <Plus size={11} />
                                </StepButton>
                              </div>
                            );
                          })}
                        </div>
                      ) : !selectMode && (
                        // The card itself: + adds its usual finish, − takes any copy.
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '4px', marginTop: '0.25rem' }}>
                          <StepButton label={t('addFlow.removeOne', { name: displayName(card) })} disabled={!have}
                            onPress={() => removeOne(card, null)}>
                            <Minus size={12} />
                          </StepButton>
                          <span style={STEP_COUNT}>{card.owned}</span>
                          <StepButton label={t('addFlow.addOne', { name: displayName(card), finish: printingLabel(t, defaultFinish(card, data.game), data.game) })}
                            onPress={() => addOne(card, defaultFinish(card, data.game))}>
                            <Plus size={12} />
                          </StepButton>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {zoom && <CardImageZoom card={zoom} onClose={() => setZoom(null)} />}
    </div>
  );
}

// Memoized: App re-renders on every toast, and its props here are stable.
export default memo(SetCompletion);
