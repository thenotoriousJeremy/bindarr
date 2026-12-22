import { useState, useEffect, useRef } from 'react';
import { X, MapPin, Trash2, Star, Maximize2, ExternalLink, Search, Layers, FlipHorizontal2, ArrowLeftRight, Minus, Plus, Tag, HandCoins } from 'lucide-react';
import { getCardDisplayName } from '../utils/langHelper';
import { translatedName, setCode, isEnglish } from '../utils/languages';
import { formatPrice, priceText } from '../utils/formatPrice';
import Price from './Price';
import { resolveCardPrice } from '../utils/resolveCardPrice';
import { conditionLabel, printingLabel } from '../utils/cardOptions';
import { tcgplayerUrl, cardmarketUrl, searchUrl, priceSource, noLinkReason } from '../utils/marketplaceLinks';
import CardImage from './CardImage';
import CardImageZoom from './CardImageZoom';
import CardEntryFields from './CardEntryFields';
import PriceHistoryChart from './PriceHistoryChart';
import AddToDeckSelect from './AddToDeckSelect';
import AddToListSelect from './AddToListSelect';
import WishlistHeart from './WishlistHeart';
import UsedInDecks from './UsedInDecks';
import CardArtEditor from './CardArtEditor';
import CustomCardActions from './CustomCardActions';
import Modal from './Modal';
import { onActivateKey } from '../utils/a11y';
import { useT } from '../utils/i18n';
import { undoToast, historyUndo } from '../utils/undo';
import StackCopies from './StackCopies';
import SellCopiesDialog from './SellCopiesDialog';
import CopyHistory from './CopyHistory';
import TagPicker from './TagPicker';
import PrintingPicker from './PrintingPicker';
import { useTags, tagChipStyle } from '../utils/useTags';
import { mixedFields } from '../utils/stackTiles';
import { loadStoredUser } from '../utils/storedUser';
import { valuationOf, copyValueFrom, conditionFactor } from '../../../shared/copyAttributes.mjs';
import RiotNotice from './RiotNotice';
import { isLandscape } from '../utils/riftbound';
import { apiErrorText } from '../utils/apiError';
import { LatestRequest, isAbortError } from '../utils/request';
import { useApi } from '../utils/useApi';
import { bulkResultText } from '../utils/bulkResult';
import { localizedPreview, savedPrintingFields } from '../utils/inspectorCard';
import { canOpenTradeHistory } from '../utils/tradeAccess';
import { receivedFromText } from '../utils/transferView';
import { addedAtFromInput, addedAtInputValue, localInputValue } from '../utils/addedAt';
import { valueFetchKind, valueSource } from '../utils/valueFetch';
import { fillParts } from '../utils/translate';
import { isDeviceMode } from '../apiBase';

// MTG color identity pip colors (WUBRG), approximating the printed mana colors.
const MTG_COLOR_BG = {
  White: '#f8f6d8', Blue: '#0e68ab', Black: '#2b2422', Red: '#d3202a', Green: '#00733e'
};
const MTG_COLOR_FG = {
  White: '#3a3520', Blue: '#fff', Black: '#fff', Red: '#fff', Green: '#fff'
};

// The fields an edit over several copies shows as "Mixed" when they disagree.
const EDIT_FIELDS = ['condition', 'printing', 'language', 'purchase_price', 'notes', 'is_trade', 'grader', 'grade',
  'market_value', 'location_id', 'added_at', 'signed', 'altered', 'misprint', 'proxy'];
const FLAG_NAMES = ['signed', 'altered', 'misprint', 'proxy'];
// The container picker's "keep each copy where it is", for copies in several.
const KEEP = '__keep';

// Where a fetched value came from: the price service by name, linked to its site
// (utils/valueFetch.js), or any other word as it was stored (an import's).
function valueSourceLabel(id) {
  const known = valueSource(id);
  if (!known) return id;
  return (
    <a key="source" href={known.url} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', textDecoration: 'underline' }}>
      {known.name}
    </a>
  );
}

// The copies a popup stands for: a stacked tile's rows, else the one row.
const memberIdsOf = (c) => (c && Array.isArray(c.member_ids) && c.member_ids.length
  ? c.member_ids
  : [c && (c.entry_id || c.id)].filter(Boolean));

function getSlotNumber(c) {
  if (!c) return null;
  if (c.slot != null) return c.slot;
  if (c.slot_number != null) return c.slot_number;
  if (c.__slotNumber != null) return c.__slotNumber;
  if (typeof c.position === 'number') {
    if (c.position >= 1000) return Math.floor(c.position / 1000);
    return Math.floor(c.position) + 1;
  }
  return null;
}

// Where this copy came from, when it came by trade or gift: from another member
// (acquired_transfer_*), from someone outside Bindarr (acquired_external_*), or
// recorded after the fact (acquired_historical_trade_*). Each line can open the
// record in Trades & Gifts, where this device keeps it: a phone in device mode
// holds only the deals made outside Bindarr (utils/tradeAccess). Opening one
// closes the popup, as "Propose trade" does: left open in the tab behind, it
// would keep its keyboard trap over the page shown instead.
function TradeProvenance({ card, onViewTrade, onClose }) {
  const { t } = useT();
  const unknown = t('transfer.unknownUser');
  const lines = [
    card.acquired_transfer_id != null && {
      type: 'internal',
      id: card.acquired_transfer_id,
      text: receivedFromText(t, { ...card, acquired_transfer_type: card.acquired_transfer_type === 'gift' ? 'gift' : 'trade' }),
    },
    card.acquired_external_transaction_id != null && {
      type: 'external',
      id: card.acquired_external_transaction_id,
      text: receivedFromText(t, { ...card, acquired_external_transaction_type: card.acquired_external_transaction_type === 'gift' ? 'gift' : 'trade' }, { outside: true }),
    },
    card.acquired_historical_trade_id != null && {
      type: 'historical',
      id: card.acquired_historical_trade_id,
      text: t('inspector.historicalTrade', { user: card.acquired_historical_trade_partner || unknown }),
    },
  ].filter(Boolean);
  if (!lines.length) return null;
  const deviceMode = isDeviceMode();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', background: 'var(--surface-1)', border: '1px solid var(--border-glass)', borderRadius: 'var(--radius-sm)', padding: '0.75rem' }}>
      <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
        {t('inspector.tradeProvenance')}
      </div>
      {lines.map(line => (
        <div key={line.type} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
          <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem' }}>{line.text}</span>
          {onViewTrade && canOpenTradeHistory(line.type, { deviceMode }) && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onViewTrade({ type: line.type, id: line.id }); onClose?.(); }}>
              {t('inspector.viewTradeHistory')}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// Shared card detail popup used by Dashboard, CollectionList and LocationManager.
// Self-contained: owns its edit form (PUT) and delete (DELETE) so every screen
// gets the same rich view + edit without duplicating the form. onUpdate() lets
// the parent refetch after a change. onViewStorage is optional (hidden if absent).
function CardInspectorModal({ card, onClose, onUpdate, onDeleted, showToast, onViewStorage, onProposeTrade, onViewTrade, startInEdit = false }) {
  const { t } = useT();
  const [mode, setMode] = useState('view');
  const [locations, setLocations] = useState([]);
  const [q, setQ] = useState(1);
  const [condition, setCondition] = useState('Near Mint');
  const [printing, setPrinting] = useState('Normal');
  const [language, setLanguage] = useState('English');
  const [purchasePrice, setPurchasePrice] = useState(0);
  const [locationId, setLocationId] = useState('');
  const [isTrade, setIsTrade] = useState(0);
  const [favorite, setFavorite] = useState(0);
  const [notes, setNotes] = useState('');
  const [grader, setGrader] = useState('Raw');
  const [grade, setGrade] = useState('');
  const [certNumber, setCertNumber] = useState('');
  const [marketValue, setMarketValue] = useState('');
  // When the copy was added, as a datetime-local value on the reader's clock.
  const [addedAt, setAddedAt] = useState('');
  const [fetchingValue, setFetchingValue] = useState(false);
  // The copies this popup stands for (memberIdsOf), kept here because adding,
  // removing and splitting copies from the popup changes them; their full rows,
  // read when there is more than one; and what an edit applies to: every copy,
  // one group of them (`ids`), or `count` of `ids` (a split).
  const [members, setMembers] = useState(() => memberIdsOf(card));
  const [copies, setCopies] = useState(null);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState({ ids: null, count: null });
  const [mixed, setMixed] = useState([]);
  const [flags, setFlags] = useState({ signed: 0, altered: 0, misprint: 0, proxy: 0 });
  const [deleteChoice, setDeleteChoice] = useState(false);
  // Selling: the stack's "which copies?" question, and the copies the sale dialog
  // is open for.
  const [sellChoice, setSellChoice] = useState(false);
  const [selling, setSelling] = useState(null);
  const [editingTags, setEditingTags] = useState(false);
  const initialForm = useRef(null);
  const { tags: allTags, byId: tagById, create: createTag } = useTags();
  const [localizedCard, setLocalizedCard] = useState(null);
  const [prevTargetId, setPrevTargetId] = useState(card?.entry_id || card?.id || null);
  const [isFullScreen, setIsFullScreen] = useState(false);
  // Showing the back face of a double-faced Magic card (#103).
  const [showBack, setShowBack] = useState(false);
  // Other printings of this card, for re-filing copies saved under the wrong set.
  const [pickingPrinting, setPickingPrinting] = useState(false);
  const hasToggledRef = useRef(false);
  // The localized printing a language switch looks up. Only the newest answer
  // may land, and never one for a card that has since been closed or replaced.
  const langRequest = useRef(null);
  if (!langRequest.current) langRequest.current = new LatestRequest();


  const targetEntryId = card?.entry_id || card?.id;
  if (targetEntryId !== prevTargetId) {
    setPrevTargetId(targetEntryId);
    if (localizedCard) setLocalizedCard(null);
    // A new card opens on its front, not on whichever side the last one was left.
    if (showBack) setShowBack(false);
    setMembers(memberIdsOf(card));
    setCopies(null);
    setDeleteChoice(false);
    setSellChoice(false);
    setSelling(null);
    setEditingTags(false);
    setPickingPrinting(false);
  }
  const isStack = members.length > 1;
  const membersKey = members.join(',');

  const activeCard = card ? (localizedCard || card) : null;
  // A custom card's details, picture included, are its creator's to change.
  const customId = activeCard?.game === 'custom' ? (activeCard.card_id || activeCard.id) : null;
  const { data: customCard } = useApi(customId ? `/api/custom-cards/${encodeURIComponent(customId)}` : null);
  const mayEditCustom = !!customId && customCard?.id === customId && !!customCard.can_edit;
  const flipped = showBack && !!activeCard?.image_url_back;
  // The back face as a card of its own for CardImage. No id on purpose: contributed
  // art is keyed by card id and is front art, so it must not cover the back.
  const faceCard = flipped
    ? { name: activeCard.name, game: activeCard.game, image_url: activeCard.image_url_back }
    : activeCard;

  // The containers the edit form offers, read each time a card opens rather than
  // once: the screens that host this popup stay mounted all session, so a
  // container made since was never in the list.
  useEffect(() => {
    if (!targetEntryId) return undefined;
    let cancelled = false;
    fetch('/api/locations')
      .then(r => r.ok ? r.json() : [])
      .then(list => { if (!cancelled && Array.isArray(list)) setLocations(list); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [targetEntryId]);

  // The form as the card stands: when another card opens, and on Cancel, so an
  // abandoned edit (a language switch included) leaves nothing behind. `mixedList`
  // names the fields the copies being edited disagree on: those start on "Mixed"
  // (an empty value), which leaves each copy's own value alone unless changed.
  const loadForm = (from, mixedList = []) => {
    const isMixed = (f) => mixedList.includes(f);
    langRequest.current.cancel();
    setLocalizedCard(null);
    setMixed(mixedList);
    const next = {
      q: String(from.quantity ?? 1),
      condition: isMixed('condition') ? '' : (from.condition || 'Near Mint'),
      printing: isMixed('printing') ? '' : (from.printing || 'Normal'),
      language: isMixed('language') ? '' : (from.language || 'English'),
      purchasePrice: isMixed('purchase_price') ? '' : (from.purchase_price == null ? '' : String(from.purchase_price)),
      locationId: isMixed('location_id') ? KEEP : (from.location_id || ''),
      isTrade: isMixed('is_trade') ? null : (from.is_trade ? 1 : 0),
      notes: isMixed('notes') ? '' : (from.notes || ''),
      grader: isMixed('grader') ? 'Raw' : (from.grader || 'Raw'),
      grade: isMixed('grade') || from.grade == null ? '' : String(from.grade),
      certNumber: from.cert_number || '',
      marketValue: isMixed('market_value') || from.market_value == null ? '' : String(from.market_value),
      addedAt: isMixed('added_at') ? '' : addedAtInputValue(from.added_at),
      flags: Object.fromEntries(FLAG_NAMES.map(f => [f, isMixed(f) ? null : (Number(from[f]) ? 1 : 0)])),
    };
    setQ(next.q);
    setCondition(next.condition);
    setPrinting(next.printing);
    setLanguage(next.language);
    setPurchasePrice(next.purchasePrice);
    setLocationId(next.locationId);
    setIsTrade(next.isTrade);
    setFavorite(from.favorite ? 1 : 0);
    setNotes(next.notes);
    setGrader(next.grader);
    setGrade(next.grade);
    setCertNumber(next.certNumber);
    setMarketValue(next.marketValue);
    setAddedAt(next.addedAt);
    setFlags(next.flags);
    initialForm.current = next;
  };

  // The full rows of a stack's copies, for the copies panel and for knowing which
  // fields they disagree on. One request for all of them (POST /collection/lookup).
  const loadCopies = async (ids = members) => {
    if (ids.length < 2) { setCopies(null); return null; }
    try {
      const res = await fetch('/api/collection/lookup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry_ids: ids }),
      });
      const rows = res.ok ? await res.json() : [];
      setCopies(Array.isArray(rows) ? rows : []);
      return rows;
    } catch {
      setCopies([]);
      return [];
    }
  };
  useEffect(() => {
    if (!card || members.length < 2) { setCopies(null); return; }
    loadCopies(members);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when the copies change, not on every render
  }, [membersKey]);

  // The copies an edit is for, and the fields they disagree on.
  const scopeCopies = (ids, count) => {
    const all = copies && copies.length ? copies : [card];
    const chosen = ids ? all.filter(c => ids.includes(c.entry_id)) : all;
    return count ? chosen.slice(0, count) : chosen;
  };
  // Open the edit form for every copy (no ids), one group (`ids`), or a split of
  // `count` of `ids`. A form over one copy is the full single edit.
  const startEdit = (ids = null, count = null) => {
    const over = scopeCopies(ids, count);
    const several = (count || (ids ? ids.length : members.length)) > 1;
    loadForm({ ...(over[0] || card), quantity: ids || count ? (count || ids.length) : (card.quantity ?? members.length) },
      several ? mixedFields(over, EDIT_FIELDS) : []);
    setScope({ ids, count });
    setMode('edit');
  };

  useEffect(() => {
    if (!card) { langRequest.current.cancel(); return; }
    hasToggledRef.current = false;
    setMode(startInEdit ? 'edit' : 'view');
    setScope({ ids: null, count: null });
    loadForm(card, memberIdsOf(card).length > 1 && card.stack
      ? [card.stack.mixedPrinting && 'printing', card.stack.mixedCondition && 'condition'].filter(Boolean)
      : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset form only when the entry changes, not on every card mutation
  }, [targetEntryId, startInEdit]);

  // A preview of the printing in the chosen language, on a copy: the caller's
  // card is left alone until the edit is saved (handleSave), so a Cancel or a
  // close takes it back. Assigning onto the caller's object used to keep the
  // switch even after a cancel.
  const handleLanguageChange = async (newLang) => {
    setLanguage(newLang);
    if (!activeCard) return;
    const req = langRequest.current.begin();
    try {
      const cardId = activeCard.card_id || activeCard.id;
      const resp = await fetch(`/api/cards/${encodeURIComponent(cardId)}/printing?lang=${encodeURIComponent(newLang)}&game=${activeCard.game || activeCard.supertype || ''}`, { signal: req.signal });
      if (resp.ok) {
        const localized = await resp.json();
        if (!req.isLatest()) return;
        if (localized && localized.id) setLocalizedCard(localizedPreview(card, localized, newLang));
      }
    } catch (e) {
      if (!isAbortError(e)) console.warn('Could not switch to localized printing:', e);
    }
  };

  const handleClose = () => {
    if (hasToggledRef.current && onUpdate) {
      onUpdate();
    }
    onClose && onClose();
  };


  if (!card || !activeCard) return null;

  // The fields the form changed, as the edit endpoints take them. A field that
  // started on "Mixed" counts only once it is given a value.
  const changedFields = () => {
    const was = initialForm.current || {};
    const out = {};
    if (condition && condition !== was.condition) out.condition = condition;
    if (printing && printing !== was.printing) out.printing = printing;
    if (language && language !== was.language) out.language = language;
    if (purchasePrice !== was.purchasePrice) out.purchase_price = purchasePrice === '' ? null : parseFloat(purchasePrice);
    if (marketValue !== was.marketValue) out.market_value = marketValue === '' ? null : parseFloat(marketValue);
    if (locationId !== was.locationId && locationId !== KEEP) out.location_id = locationId ? parseInt(locationId, 10) : null;
    if (isTrade !== null && isTrade !== was.isTrade) out.is_trade = !!isTrade;
    if (notes !== was.notes) out.notes = notes;
    if (addedAt && addedAt !== was.addedAt) {
      const when = addedAtFromInput(addedAt);
      if (when) out.added_at = when;
    }
    if (grader !== was.grader || grade !== was.grade || certNumber !== was.certNumber) {
      out.grader = grader;
      out.grade = grade === '' ? null : parseFloat(grade);
      if (grader !== 'Raw' && certNumber.trim()) out.cert_number = certNumber.trim();
    }
    for (const flag of FLAG_NAMES) {
      if (flags[flag] != null && flags[flag] !== (was.flags || {})[flag]) out[flag] = !!flags[flag];
    }
    return out;
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!targetEntryId) return;
    const changes = changedFields();
    const several = scope.count ? scope.count > 1 || (scope.ids || members).length > 1 : (scope.ids || members).length > 1;
    const wholeStack = !scope.ids && !scope.count;
    const qNum = Math.max(1, parseInt(q, 10) || 1);
    const qtyChanged = wholeStack && qNum !== (card.quantity ?? members.length);
    setBusy(true);
    try {
      // One copy: the single edit, with only what changed (and the new quantity,
      // which adds or trims copies around it).
      if (!several) {
        const id = scope.ids ? scope.ids[0] : targetEntryId;
        const body = { ...changes };
        if (qtyChanged) { body.quantity = qNum; body.stack_entry_ids = members; }
        if (!Object.keys(body).length) { setMode('view'); return; }
        const res = await fetch(`/api/collection/${id}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        const saved = await res.json().catch(() => ({}));
        if (!res.ok) {
          // The server's own words when it has any: a duplicate cert number names
          // the card already holding it.
          showToast && showToast(apiErrorText(t, saved, 'inspector.errUpdate'));
          return;
        }
        // Saved, so the caller's object mirrors the server, for a screen that keeps
        // it without refetching (the scanner's recent strip). A language switch
        // brings the localized printing's identity along.
        if (localizedCard && localizedCard.language === language) Object.assign(card, savedPrintingFields(localizedCard));
        if (qtyChanged) card.quantity = qNum;
        for (const [field, value] of Object.entries(changes)) card[field] = typeof value === 'boolean' ? (value ? 1 : 0) : value;
        card.price_trend = resolveCardPrice(card, card.printing);
        if (Array.isArray(saved.stack_entry_ids)) { card.member_ids = saved.stack_entry_ids; setMembers(saved.stack_entry_ids); }
        const undo = historyUndo(saved) || (saved.trash_batch ? { kind: 'trash', batch: saved.trash_batch } : null);
        showToast && showToast(t(saved.container_full ? 'inspector.savedContainerFull' : 'inspector.entryUpdated'),
          undoToast(undo, { showToast, t, onDone: () => onUpdate && onUpdate() }));
        onUpdate && onUpdate();
        onClose();
        return;
      }

      // Several copies: the quantity first (a whole stack only), then every changed
      // field on the copies the edit is for, in one batch an Undo puts back.
      let ids = scope.ids || members;
      let quantityUndo = null;
      if (qtyChanged) {
        const res = await fetch(`/api/collection/${targetEntryId}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ quantity: qNum, stack_entry_ids: members }),
        });
        const saved = await res.json().catch(() => ({}));
        if (!res.ok) { showToast && showToast(apiErrorText(t, saved, 'inspector.errUpdate')); return; }
        if (Array.isArray(saved.stack_entry_ids)) { ids = saved.stack_entry_ids; card.member_ids = ids; setMembers(ids); }
        card.quantity = qNum;
        quantityUndo = saved.trash_batch ? { kind: 'trash', batch: saved.trash_batch } : historyUndo({ history_batch: saved.added_batch });
      }
      if (!Object.keys(changes).length) {
        if (qtyChanged) {
          showToast && showToast(t('inspector.entryUpdated'), undoToast(quantityUndo, { showToast, t, onDone: () => onUpdate && onUpdate() }));
          onUpdate && onUpdate();
          onClose();
        } else {
          setMode('view');
        }
        return;
      }
      const res = await fetch('/api/collection/edit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entry_ids: ids,
          ...(scope.count ? { count: scope.count } : {}),
          changes: changes.notes !== undefined ? { ...changes, notes: { mode: 'replace', text: changes.notes } } : changes,
        }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) { showToast && showToast(apiErrorText(t, result, 'inspector.errUpdate')); return; }
      if (wholeStack) {
        for (const [field, value] of Object.entries(changes)) {
          if (field !== 'notes') card[field] = typeof value === 'boolean' ? (value ? 1 : 0) : value;
        }
      }
      const skipped = Object.entries(result.skipped || {}).map(([reason, n]) => t(`bulkEdit.skipped.${reason}`, { count: n })).join(' ');
      showToast && showToast(`${t(scope.count ? 'stack.splitDone' : 'bulkEdit.done', { count: result.affected || 0 })}${skipped ? ` ${skipped}` : ''}`,
        undoToast(historyUndo(result) || quantityUndo, { showToast, t, onDone: () => onUpdate && onUpdate() }));
      onUpdate && onUpdate();
      onClose();
    } catch (err) {
      console.error(err);
      showToast && showToast(t('inspector.errEdit'));
    } finally {
      setBusy(false);
    }
  };

  // The signed-in user as App keeps it: how they value copies (below), and which
  // price service the value button asks (utils/valueFetch.js).
  const storedUser = loadStoredUser();
  // The copy a fetch prices: the one the form is for, as saved, since that is
  // what the server reads. A group or a split of a stack is copies alike, so its
  // first copy stands for them; the whole stack is the tile's own copy. A stack
  // never mixes grades, but its ungraded copies can differ in condition, which is
  // what an ungraded copy is priced at, so the tile's copy is not theirs.
  const fetchEntryId = (scope.ids && scope.ids[0]) || targetEntryId;
  const fetchCopy = (copies && copies.find(c => c.entry_id === fetchEntryId)) || card;
  const fetchKind = valueFetchKind({
    grader,
    savedGrader: fetchCopy.grader,
    game: card.game || card.supertype,
    tcgplayerProductId: card.tcgplayer_product_id,
    mixedCondition: mixed.includes('condition'),
  }, storedUser);

  // Ask the owner's price service what this copy is worth (a slab at its grade, or
  // with PokeInvest an ungraded copy at its condition) and drop the answer into
  // the field. One card, one request, because the free tiers are metered — so
  // this is a button the owner presses, never a sweep.
  const handleFetchValue = async () => {
    if (!fetchEntryId) return;
    setFetchingValue(true);
    try {
      const res = await fetch(`/api/collection/${fetchEntryId}/market-value/fetch`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setMarketValue(String(data.market_value));
        // Stored on that copy already, with where it came from, so the screen
        // behind refetches on close. When the form edits that copy alone, the
        // fetched value is also where the form now starts: a Save would otherwise
        // send it again as a value typed by the owner, and lose its source.
        hasToggledRef.current = true;
        const editing = scope.count || (scope.ids ? scope.ids.length : members.length);
        if (editing === 1 && initialForm.current) {
          initialForm.current = { ...initialForm.current, marketValue: String(data.market_value) };
        }
        if (fetchEntryId === targetEntryId) {
          card.market_value = data.market_value;
          card.market_value_source = data.source;
        }
        if (isStack) loadCopies();
        showToast && showToast(t('inspector.valueFetched', { basis: data.basis }));
      } else {
        // The provider's refusals name what to do instead ("enter it by hand", "check
        // the key in Settings"), which a generic failure toast would throw away.
        showToast && showToast(data.error || (fetchKind === 'sold' ? t('inspector.errFetchSoldValue') : t('inspector.errFetchValue')));
      }
    } catch (err) {
      console.error(err);
      showToast && showToast(t('common.errBackend'));
    } finally {
      setFetchingValue(false);
    }
  };

  // Favourite and For Trade from the view. On a stack, the favourite is the
  // stack's (every copy); For Trade is counted and stepped instead (setTradeCount).
  // Only the toggled flag is sent: a toggle must never change how many copies
  // there are or where they live.
  const handleQuickToggle = async (field, value) => {
    if (!targetEntryId) return;
    const next = value ? 1 : 0;
    const before = field === 'favorite' ? favorite : isTrade;
    const apply = (v) => {
      if (field === 'favorite') setFavorite(v); else setIsTrade(v);
      card[field] = v;
    };
    apply(next);
    try {
      const res = isStack
        ? await fetch('/api/collection/edit', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ entry_ids: members, changes: { [field]: !!next } }),
        })
        : await fetch(`/api/collection/${targetEntryId}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [field]: next }),
        });
      if (res.ok) {
        hasToggledRef.current = true;
        showToast && showToast(t('inspector.cardUpdated'));
        if (isStack) loadCopies();
      } else {
        apply(before);
        showToast && showToast(t('inspector.errUpdate'));
      }
    } catch (err) {
      console.error(err);
      apply(before);
      showToast && showToast(t('inspector.errUpdateGeneric'));
    }
  };

  // "2 of 4 for trade": mark one more copy, or one fewer. The server picks which
  // (one in no container first), among the copies that are not, or are, marked.
  const tradeCount = isStack ? (copies || []).filter(c => Number(c.is_trade)).length : (isTrade ? 1 : 0);
  const setTradeCount = async (delta) => {
    const pool = (copies || []).filter(c => (delta > 0 ? !Number(c.is_trade) : Number(c.is_trade))).map(c => c.entry_id);
    if (!pool.length) return;
    setBusy(true);
    try {
      const res = await fetch('/api/collection/edit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry_ids: pool, count: 1, changes: { is_trade: delta > 0 } }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      hasToggledRef.current = true;
      await loadCopies();
    } catch (err) {
      console.error(err);
      showToast && showToast(t('inspector.errUpdate'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddToDeck = async (deckId) => {
    if (!targetEntryId || !deckId) return;
    try {
      const res = await fetch('/api/collection/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry_ids: members, action: 'add_to_deck', value: deckId })
      });
      const data = await res.json().catch(() => ({}));
      // In the interface language, from the answer's count (utils/bulkResult);
      // the server's English only when a deck refused the card and says why.
      showToast && showToast(res.ok
        ? (typeof data.affected === 'number' || data.message ? bulkResultText(t, 'add_to_deck', deckId, data) : t('inspector.addedToDeck'))
        : apiErrorText(t, data, 'inspector.errAddDeck'));
    } catch (err) {
      console.error(err);
      showToast && showToast(t('inspector.errAddDeckGeneric'));
    }
  };

  // "Change printing" after the fact: every copy this popup stands for moves to the
  // printing picked (another printing of the same card; the server refuses any
  // other). A stack moves together; split a copy off first to move only it.
  const handleChangePrinting = async (picked) => {
    if (!targetEntryId) return;
    setPickingPrinting(false);
    try {
      const res = isStack
        ? await fetch('/api/collection/edit', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ entry_ids: members, changes: { card_id: picked.id } }),
        })
        : await fetch(`/api/collection/${targetEntryId}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ card_id: picked.id }),
        });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast && showToast(t('inspector.entryUpdated'), undoToast(historyUndo(body), { showToast, t, onDone: () => onUpdate && onUpdate() }));
        onUpdate && onUpdate();
        onClose();
      } else {
        showToast && showToast(apiErrorText(t, body, 'inspector.errUpdate'));
      }
    } catch (err) {
      console.error(err);
      showToast && showToast(t('inspector.errUpdateGeneric'));
    }
  };

  // Which copies "one copy" (or `n` of them) means: those in no container first
  // (nothing to re-file), then the newest. Among `ids` when given, else the whole
  // stack.
  const pickSome = (ids = null, n = 1) => {
    const pool = (copies && copies.length ? copies : [{ entry_id: targetEntryId, location_id: card.location_id }])
      .filter(c => !ids || ids.includes(c.entry_id));
    return [...pool].sort((a, b) => (a.location_id ? 1 : 0) - (b.location_id ? 1 : 0) || b.entry_id - a.entry_id)
      .slice(0, n).map(c => c.entry_id);
  };
  const pickOne = (ids = null) => pickSome(ids, 1)[0];

  // Copies that left the stack (deleted, sold): the popup goes on with the rest,
  // and stands for one of them if the copy it was opened on is among those gone.
  const dropMembers = (gone) => {
    const left = members.filter(id => !gone.includes(id));
    card.member_ids = left;
    card.quantity = left.length;
    if (left.length && gone.includes(card.entry_id)) card.entry_id = left[0];
    setMembers(left);
    return left;
  };

  // Delete: one copy, or (a stack) all of them. Into the trash either way, with Undo.
  const deleteCopies = async (all) => {
    if (!targetEntryId) return;
    const one = all ? null : (isStack ? pickOne() : targetEntryId);
    setDeleteChoice(false);
    try {
      const res = all
        ? await fetch('/api/collection/bulk', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ entry_ids: members, action: 'delete' }),
        })
        : await fetch(`/api/collection/${one}`, { method: 'DELETE' });
      if (!res.ok) { showToast && showToast(t('collection.errDelete')); return; }
      const data = await res.json().catch(() => ({}));
      const message = all && isStack
        ? t('stack.deletedAll', { count: members.length, name: card.name })
        : t('collection.cardRemoved', { name: card.name });
      showToast && showToast(message, undoToast(
        data.trash_batch && { kind: 'trash', batch: data.trash_batch },
        { showToast, t, onDone: () => onUpdate && onUpdate() }
      ));
      if (!all && isStack) {
        dropMembers([one]);
        onUpdate && onUpdate();
        return;
      }
      onDeleted && onDeleted(targetEntryId);
      onUpdate && onUpdate();
      onClose();
    } catch (err) {
      console.error(err);
      showToast && showToast(t('common.errBackend'));
    }
  };
  const handleDelete = () => {
    if (isStack) { setSellChoice(false); setDeleteChoice(true); return; }
    if (!window.confirm(t('collection.confirmDeleteCard', { name: card.name }))) return;
    deleteCopies(false);
  };

  // Sell: the dialog records the sale among the outside deals (Trades & Gifts) and
  // the copies leave the collection, with Undo. One copy; on a stack, one or all of
  // them, or some of one group (StackCopies).
  const sellCopies = (ids) => {
    setSellChoice(false);
    setDeleteChoice(false);
    if (ids.length) setSelling(ids);
  };
  const handleSell = () => {
    if (isStack) { setDeleteChoice(false); setSellChoice(true); return; }
    sellCopies([targetEntryId]);
  };
  const afterSale = (result) => {
    if (result && result.undone) { onUpdate && onUpdate(); return; }
    const sold = (selling || []).map(Number);
    const left = members.filter(id => !sold.includes(Number(id)));
    if (!left.length) {
      onDeleted && onDeleted(targetEntryId);
      onUpdate && onUpdate();
      onClose();
      return;
    }
    dropMembers(members.filter(id => sold.includes(Number(id))));
    hasToggledRef.current = true;
    onUpdate && onUpdate();
  };

  // −/+ on a group of copies: remove one like them (to the trash), or add one
  // more like them (the quantity reconcile copies the group's first copy).
  const adjustGroup = async (group, delta) => {
    setBusy(true);
    try {
      if (delta < 0) {
        const one = pickOne(group.ids);
        const res = await fetch(`/api/collection/${one}`, { method: 'DELETE' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        dropMembers([one]);
        showToast && showToast(t('stack.removedOne'), undoToast(data.trash_batch && { kind: 'trash', batch: data.trash_batch },
          { showToast, t, onDone: () => onUpdate && onUpdate() }));
      } else {
        const res = await fetch(`/api/collection/${group.ids[0]}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ quantity: group.count + 1, stack_entry_ids: group.ids }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const made = (data.stack_entry_ids || []).filter(id => !members.includes(id));
        const next = [...members, ...made];
        card.member_ids = next;
        card.quantity = next.length;
        setMembers(next);
        showToast && showToast(t(data.unplaced_copies ? 'stack.addedOneUnsorted' : 'stack.addedOne'),
          undoToast(historyUndo({ history_batch: data.added_batch }), { showToast, t, onDone: () => onUpdate && onUpdate() }));
      }
      hasToggledRef.current = true;
    } catch (err) {
      console.error(err);
      showToast && showToast(t('inspector.errUpdate'));
    } finally {
      setBusy(false);
    }
  };

  // Tags: what every copy here carries (the picker's value), and the change to it
  // applied to all of them, undoable like any edit.
  const tagIdsOf = (c) => (c && Array.isArray(c.tag_ids) ? c.tag_ids : []);
  const tagRows = isStack && copies && copies.length ? copies : [card];
  const sharedTags = tagRows.reduce((acc, c, i) => (i === 0 ? tagIdsOf(c) : acc.filter(id => tagIdsOf(c).includes(id))), []);
  const someTags = [...new Set(tagRows.flatMap(tagIdsOf))].filter(id => !sharedTags.includes(id));
  const saveTags = async (ids) => {
    const add = ids.filter(id => !sharedTags.includes(id));
    const remove = sharedTags.filter(id => !ids.includes(id));
    if (!add.length && !remove.length) return;
    try {
      const res = await fetch('/api/collection/edit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry_ids: members, changes: { ...(add.length ? { tags_add: add } : {}), ...(remove.length ? { tags_remove: remove } : {}) } }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      card.tag_ids = [...new Set([...tagIdsOf(card).filter(id => !remove.includes(id)), ...add])];
      hasToggledRef.current = true;
      if (isStack) await loadCopies(); else setCopies(null);
    } catch (err) {
      console.error(err);
      showToast && showToast(t('inspector.errUpdate'));
    }
  };

  // What this copy is worth to its owner, as the collection values it: the market
  // price of the finish picked, less the condition's share when they value by
  // condition (Settings), nothing for a proxy (shared/copyAttributes.mjs).
  const valuation = valuationOf(storedUser);

  // Resolved against the printing selected RIGHT NOW, not the one that was saved
  // when this row was fetched. `card.price_trend` arrives from the server already
  // resolved for the stored printing, so rendering it directly meant switching
  // Normal to Reverse Holofoil in the form changed nothing on screen — the number
  // only caught up after a save and a refetch, which reads as "prices don't
  // respond to the foil type". Same resolution order as the server.
  const displayPrice = resolveCardPrice(activeCard, printing);
  // The copy's own value: its finish's price less its condition's share (when the
  // owner values by condition), the value set on it, or nothing for a proxy.
  const copyWorth = copyValueFrom(displayPrice, {
    condition: condition || activeCard.condition, grader, proxy: flags.proxy, market_value: activeCard.market_value,
  }, valuation);
  const conditionOff = valuation.byCondition && !(activeCard.market_value > 0) && grader === 'Raw' && !Number(flags.proxy)
    && condition && condition !== 'Near Mint' ? Math.round((1 - conditionFactor(condition, valuation.factors)) * 100) : 0;
  // A stack's totals, once its copies are read: what they are worth and cost.
  const stackTotals = isStack && copies && copies.length ? copies.reduce((acc, c) => ({
    value: acc.value + (Number(c.price_trend) || 0),
    paid: acc.paid + (Number(c.purchase_price) || 0),
  }), { value: 0, paid: 0 }) : null;
  const editingCount = scope.count || (scope.ids ? scope.ids.length : members.length);
  const mixedNotes = mixed.includes('notes');

  return (
    <>
    <Modal onClose={handleClose} label={activeCard.name} closeOnBackdrop={mode !== 'edit'} className={`glass-panel card-inspector ${mode === 'edit' ? 'mode-edit' : ''}`}>
        <button className="btn btn-secondary btn-icon-only" onClick={handleClose} aria-label={t('common.close')} style={{
          position: 'absolute',
          top: '1rem',
          right: '1rem',
          borderRadius: '50%',
          zIndex: 10
        }}>
          <X size={16} />
        </button>

        {/* Left side: Main Card Image Focus */}
        <div className="ci-image-col" style={{ flex: '1 1 260px', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div
            className="ci-image-wrap"
            role="button"
            tabIndex={0}
            aria-label={t('inspector.fullScreen')}
            onClick={() => setIsFullScreen(true)}
            onKeyDown={onActivateKey(() => setIsFullScreen(true))}
            title={t('inspector.zoomHint')}
            style={{ position: 'relative', width: '100%', maxWidth: isLandscape(faceCard) ? '420px' : '300px', cursor: 'pointer' }}
          >
            {/* CardImage, not a bare <img>: this was the last call site still
                reading card.image_url directly, so contributed art uploaded
                through the editor below was never shown in the very view that
                uploads it, and a card with no provider art rendered as a broken
                image icon here alone. */}
            <CardImage
              card={faceCard}
              style={{
                width: '100%',
                // A battlefield is shown the way it is printed: sideways.
                aspectRatio: isLandscape(faceCard) ? 1 / 0.718 : 0.718,
                objectFit: 'cover',
                borderRadius: 'var(--radius-md)',
                boxShadow: '0 12px 36px rgba(0,0,0,0.6), 0 0 20px rgba(255,255,255,0.05)',
                transition: 'transform 0.2s ease'
              }}
            />
            <div style={{
              position: 'absolute',
              bottom: '0.6rem',
              right: '0.6rem',
              background: 'rgba(0,0,0,0.65)',
              backdropFilter: 'blur(6px)',
              padding: '0.25rem 0.5rem',
              borderRadius: 'var(--radius-sm)',
              color: '#fff',
              fontSize: '0.65rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '0.3rem',
              pointerEvents: 'none',
              border: '1px solid rgba(255,255,255,0.15)'
            }}>
              <Maximize2 size={12} />
              <span>{t('inspector.fullScreen')}</span>
            </div>
            {activeCard.image_url_back && (
              <button
                type="button"
                className="btn btn-secondary btn-icon-only"
                // The art itself opens full screen; flipping must not.
                onClick={(e) => { e.stopPropagation(); setShowBack(b => !b); }}
                aria-label={t('inspector.flipCard')}
                aria-pressed={flipped}
                title={t('inspector.flipCard')}
                style={{ position: 'absolute', bottom: '0.6rem', left: '0.6rem', borderRadius: '50%' }}
              >
                <FlipHorizontal2 size={16} />
              </button>
            )}
          </div>
          <CardArtEditor
            card={activeCard}
            hasProviderArt={!!activeCard.image_url}
            mayEdit={mayEditCustom}
            showToast={showToast}
            onChanged={onUpdate}
          />
        </div>

        {/* Right side: Information / Edit */}
        <div className="ci-info-col" style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: '1.25rem', justifyContent: 'space-between' }}>
          <div>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
              {activeCard.is_trade === 1 && (
                <span style={{ fontSize: '0.65rem', fontWeight: 800, textTransform: 'uppercase', padding: '0.2rem 0.5rem', borderRadius: '4px', backgroundColor: 'rgba(74, 222, 128, 0.15)', color: 'var(--type-grass)', border: '1px solid rgba(74, 222, 128, 0.3)' }}>
                  {t('inspector.forTrade')}
                </span>
              )}
            </div>

            <h3 style={{ fontSize: '1.65rem', color: 'var(--text-strong)', fontWeight: 800, lineHeight: 1.15, marginBottom: '0.25rem' }}>
              {getCardDisplayName(activeCard.name, language, activeCard.printed_name, activeCard.game || activeCard.supertype)}
            </h3>
            {/* The English name when the provider gives us one for this printing
                (Magic always does). Nothing is shown for a Japan-only Pokémon
                card — no provider has an English name for it. */}
            {translatedName(activeCard) && (
              <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', fontWeight: 500, marginBottom: '0.25rem' }}>
                {translatedName(activeCard)}
              </p>
            )}
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: 500 }}>
              {activeCard.set_name}
              {/* Set code alongside the native set name: it reads the same in every
                  language, so it is the part you can search or quote. The collector
                  number is already spelled out just after, so only the code here. */}
              {!isEnglish(language) && setCode(activeCard) && (
                <span style={{ fontFamily: 'monospace', color: 'var(--text-muted)' }}> ({setCode(activeCard)})</span>
              )}
              {(activeCard.number || activeCard.collector_number || activeCard.card_number) ? ` • #${activeCard.number || activeCard.collector_number || activeCard.card_number}` : ''}{activeCard.rarity ? ` • ${activeCard.rarity}` : ''} • {t('inspector.owned', { count: activeCard.quantity ?? 1 })}
            </p>

            {/* MTG cards: show color pips + type line (Pokémon energy types are
                already conveyed via the type-glow styling elsewhere). */}
            {(activeCard.supertype === 'MTG' || activeCard.game === 'mtg') && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                {(Array.isArray(activeCard.types) ? activeCard.types : []).map(color => (
                  <span key={color} className={`mtg-color-pip mtg-color-${color.toLowerCase()}`} style={{
                    fontSize: '0.6rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.03em',
                    padding: '0.15rem 0.45rem', borderRadius: '999px',
                    background: MTG_COLOR_BG[color] || 'var(--surface-3)',
                    color: MTG_COLOR_FG[color] || 'var(--text-strong)', border: '1px solid rgba(0,0,0,0.2)'
                  }}>{color}</span>
                ))}
                {(!activeCard.types || activeCard.types.length === 0) && (
                  <span style={{ fontSize: '0.6rem', fontWeight: 800, textTransform: 'uppercase', padding: '0.15rem 0.45rem', borderRadius: '999px', background: 'var(--surface-3)', color: 'var(--text-strong)' }}>{t('inspector.colorless')}</span>
                )}
                {Array.isArray(activeCard.subtypes) && activeCard.subtypes.length > 0 && (
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{activeCard.subtypes.join(' ')}</span>
                )}
              </div>
            )}
            {/* Riftbound: domains, type, stats, the official rules text, artist, and
                the notice Riot requires next to its cards. */}
            {activeCard.game === 'riftbound' && (
              <div style={{ marginTop: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                  {(Array.isArray(activeCard.types) ? activeCard.types : []).map(d => (
                    <span key={d} style={{ fontSize: '0.6rem', fontWeight: 800, textTransform: 'uppercase', padding: '0.15rem 0.45rem', borderRadius: '999px', background: 'var(--surface-2, rgba(255,255,255,0.1))', color: 'var(--text-strong)' }}>{d}</span>
                  ))}
                  <span>{[activeCard.supertype, ...(Array.isArray(activeCard.subtypes) ? activeCard.subtypes : [])].filter(Boolean).join(' · ')}</span>
                </div>
                {(() => {
                  let stats = activeCard.attributes;
                  if (typeof stats === 'string') { try { stats = JSON.parse(stats); } catch { stats = null; } }
                  const parts = stats ? ['energy', 'might', 'power'].filter(k => stats[k] != null).map(k => `${t(`riftbound.${k}`)} ${stats[k]}`) : [];
                  return parts.length ? <div style={{ fontSize: '0.78rem', color: 'var(--text-strong)', fontWeight: 600 }}>{parts.join(' · ')}</div> : null;
                })()}
                {activeCard.card_text && <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: 0, whiteSpace: 'pre-line' }}>{activeCard.card_text}</p>}
                {activeCard.artist && <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{t('riftbound.artist', { artist: activeCard.artist })}</div>}
                <RiotNotice style={{ marginTop: '0.25rem' }} />
              </div>
            )}
          </div>

          {mode === 'edit' ? (
            <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Which copies this edit is for, said up front: the popup on a x4 used to
                  edit one copy of the four without a word. */}
              {(isStack || scope.ids || scope.count) && (
                <div role="note" style={{ fontSize: '0.8rem', background: 'rgba(59, 130, 246, 0.08)', border: '1px solid rgba(59, 130, 246, 0.3)', borderRadius: 'var(--radius-sm)', padding: '0.55rem 0.75rem', color: 'var(--text-secondary)' }}>
                  <strong style={{ color: 'var(--text-strong)' }}>
                    {scope.count
                      ? t('stack.editingSplit', { count: scope.count, total: (scope.ids || members).length })
                      : scope.ids
                        ? t('stack.editingGroup', { count: editingCount, total: members.length })
                        : t('stack.editingAll', { count: editingCount })}
                  </strong>
                  {mixed.length > 0 && <div style={{ marginTop: '0.2rem' }}>{t('stack.mixedHint')}</div>}
                </div>
              )}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: 'var(--surface-1)', padding: '0.6rem 0.9rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)' }}>
                <input type="checkbox" checked={isTrade === 1} onChange={(e) => setIsTrade(e.target.checked ? 1 : 0)} id="isTrade"
                  ref={(el) => { if (el) el.indeterminate = isTrade === null; }} style={{ width: '16px', height: '16px', cursor: 'pointer' }} />
                <label htmlFor="isTrade" style={{ cursor: 'pointer', margin: 0, fontWeight: 700, color: 'var(--text-strong)', fontSize: '0.85rem' }}>
                  {t('inspector.listedInTrade')}
                </label>
              </div>

              <CardEntryFields
                game={activeCard.game || activeCard.supertype}
                quantity={q} purchasePrice={purchasePrice} condition={condition} printing={printing} language={language}
                onQuantity={setQ} onPurchasePrice={setPurchasePrice} onCondition={setCondition} onPrinting={setPrinting} onLanguage={handleLanguageChange}
                grader={grader} grade={grade} certNumber={certNumber}
                onGrader={setGrader} onGrade={setGrade} onCertNumber={setCertNumber}
                showQuantity={!scope.ids && !scope.count}
                flags={flags} onFlags={setFlags} mixed={mixed}
              />

              {/* What this copy is worth, when the card's market price is not it —
                  a slab, a signed card, a misprint. Everything that adds up money
                  (net worth, set totals, the top-valuable list) reads this instead
                  once it is set. Empty means "use the card's price" again. */}
              <div className="form-group">
                <label htmlFor="copy-value">{t('inspector.copyValue')}</label>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <input
                    id="copy-value"
                    type="number" inputMode="decimal" min="0" step="0.01"
                    className="input-control"
                    style={{ flex: 1 }}
                    value={marketValue}
                    onChange={(e) => setMarketValue(e.target.value)}
                    placeholder={formatPrice(displayPrice)}
                  />
                  {fetchKind && (
                    <button
                      type="button" className="btn btn-secondary" onClick={handleFetchValue} disabled={fetchingValue}
                      style={{ whiteSpace: 'nowrap', fontSize: '0.75rem' }}
                    >
                      {fetchingValue
                        ? t('common.loading')
                        : (fetchKind === 'sold' ? t('inspector.fetchSoldValue') : t('inspector.fetchGradedValue'))}
                    </button>
                  )}
                </div>
                <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', marginTop: '0.3rem', lineHeight: 1.4 }}>
                  {t('inspector.copyValueHint')}
                </div>
              </div>

              <div className="form-group">
                <label>{t('inspector.storageContainer')}</label>
                <select className="select-control" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                  {mixed.includes('location_id') && <option value={KEEP}>{t('stack.keepContainers')}</option>}
                  <option value="">{t('bulk.unassignedPile')}</option>
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>{loc.name} ({loc.type})</option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="date-added">{t('inspector.dateAdded')}</label>
                <input
                  id="date-added"
                  type="datetime-local"
                  className="input-control"
                  value={addedAt}
                  max={localInputValue(new Date())}
                  onChange={(e) => setAddedAt(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label>{t('nav.notes')}</label>
                <textarea
                  className="input-control"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={mixedNotes ? t('stack.mixedNotes') : t('inspector.notesPlaceholder')}
                  rows={3}
                  style={{ resize: 'vertical', fontFamily: 'inherit' }}
                />
              </div>

              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.25rem' }}>
                <button type="button" className="btn btn-secondary" onClick={() => { setScope({ ids: null, count: null }); loadForm(card); setMode('view'); }} style={{ flex: 1 }}>{t('common.cancel')}</button>
                <button type="submit" className="btn btn-primary" disabled={busy} style={{ flex: 2 }}>
                  {editingCount > 1 ? t('stack.saveCopies', { count: editingCount }) : t('inspector.saveChanges')}
                </button>
              </div>
            </form>
          ) : (
            <>
              {/* Price Panel */}
              <div style={{ borderTop: '1px solid var(--border-glass)', borderBottom: '1px solid var(--border-glass)', padding: '0.75rem 0', display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                {/* Nobody prices a custom card: only a value set on the copy is worth showing. */}
                {(!customId || displayPrice > 0) && <div>
                  <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)', fontWeight: 700 }}>{t('inspector.marketPrice')}</div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--accent-yellow)', marginTop: '0.15rem' }}>
                    <Price value={displayPrice} currency={activeCard.price_currency} />
                  </div>
                  {/* Say where a non-English price came from and in what currency —
                      it is Cardmarket's EUR figure rendered with the app's $. */}
                  {priceSource(activeCard) && (
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', marginTop: '0.1rem' }}>
                      {t('inspector.priceVia', { source: priceSource(activeCard).name, currency: priceSource(activeCard).currency })}
                    </div>
                  )}
                  {/* Every price source this app has — TCGplayer, Scryfall,
                      Cardmarket — quotes RAW singles. None of them price slabs, and
                      a PSA 10 is worth a multiple of its raw copy. So for a graded
                      copy the number above is either a value set on this copy, or it
                      is the raw price and says so. Inventing a grade multiplier
                      would be worse than either: confidently wrong. */}
                  {activeCard.market_value > 0 ? (
                    <div style={{ fontSize: '0.62rem', color: 'var(--accent-yellow)', marginTop: '0.1rem', lineHeight: 1.35 }}>
                      {activeCard.market_value_source && activeCard.market_value_source !== 'manual'
                        ? fillParts(
                          activeCard.grader && activeCard.grader !== 'Raw' ? t('inspector.valueFromProvider') : t('inspector.valueFromSource'),
                          { source: valueSourceLabel(activeCard.market_value_source) }
                        )
                        : t('inspector.valueFromYou')}
                    </div>
                  ) : activeCard.grader && activeCard.grader !== 'Raw' && (
                    <div style={{ fontSize: '0.62rem', color: 'var(--accent-yellow)', marginTop: '0.1rem', lineHeight: 1.35 }}>
                      {t('inspector.priceRawOnly')}
                    </div>
                  )}
                  {/* Printings are priced separately; conditions are not, by anyone
                      Bindarr talks to — TCGplayer, Scryfall and Cardmarket all quote
                      a Near Mint copy. Saying so beats letting a played card show a
                      NM price with nothing to explain it, and beats inventing a
                      condition multiplier, which would be a made-up number wearing
                      the same styling as a real one. */}
                  {/* No source prices a played copy. Valued by condition (Settings), the
                      copy is worth a share of the Near Mint price, and says which; not
                      valued that way, the Near Mint price stands and says so. */}
                  {conditionOff > 0 ? (
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-secondary)', marginTop: '0.1rem', lineHeight: 1.35 }}>
                      {t('inspector.valuedAt', { price: priceText(copyWorth, activeCard.price_currency), pct: conditionOff, condition: conditionLabel(t, condition) })}
                    </div>
                  ) : Number(flags.proxy) ? (
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', marginTop: '0.1rem', lineHeight: 1.35 }}>{t('copyFlag.proxyHint')}</div>
                  ) : !(activeCard.market_value > 0) && !valuation.byCondition && condition && condition !== 'Near Mint' && (
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', marginTop: '0.1rem', lineHeight: 1.35 }}>
                      {t('inspector.priceNearMintOnly', { condition: conditionLabel(t, condition) })}
                    </div>
                  )}
                </div>}
                <div>
                  <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)', fontWeight: 700 }}>{t('inspector.purchaseValue')}</div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--text-strong)', marginTop: '0.15rem' }}>
                    {priceText(activeCard.purchase_price)}
                  </div>
                  {stackTotals && (
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-secondary)', marginTop: '0.1rem', lineHeight: 1.35 }}>
                      {t('stack.totals', { count: copies.length, value: priceText(stackTotals.value, activeCard.price_currency), paid: priceText(stackTotals.paid) })}
                    </div>
                  )}
                </div>
              </div>

              {/* The copies inside a stack, and the answer to "only one of these is
                  foil": split it off and edit just it. */}
              {isStack && (
                <StackCopies copies={copies || []} game={activeCard.game || activeCard.supertype} busy={busy}
                  onAdjust={adjustGroup}
                  onEditGroup={(group) => startEdit(group.ids)}
                  onSplit={(ids, n) => startEdit(ids, n)}
                  onSell={(ids, n) => sellCopies(pickSome(ids, n))} />
              )}

              {/* For trade: a toggle on one copy, a count on a stack. */}
              {isStack && copies && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  <span style={{ flex: 1 }}>{t('stack.forTrade', { count: tradeCount, total: copies.length })}</span>
                  <button type="button" className="btn btn-secondary btn-icon-only" disabled={busy || tradeCount === 0} onClick={() => setTradeCount(-1)}
                    aria-label={t('stack.tradeFewer')} title={t('stack.tradeFewer')} style={{ width: 26, height: 26, padding: 0 }}><Minus size={12} /></button>
                  <button type="button" className="btn btn-secondary btn-icon-only" disabled={busy || tradeCount >= copies.length} onClick={() => setTradeCount(1)}
                    aria-label={t('stack.tradeMore')} title={t('stack.tradeMore')} style={{ width: 26, height: 26, padding: 0 }}><Plus size={12} /></button>
                </div>
              )}

              {/* Tags on these copies: the ones every copy carries, the ones only some do. */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                  <Tag size={13} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                  {sharedTags.length === 0 && someTags.length === 0 && <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('tags.noneOnCard')}</span>}
                  {sharedTags.map(id => tagById.get(id) && (
                    <span key={id} style={{ ...tagChipStyle(tagById.get(id).color), borderRadius: '999px', padding: '0.1rem 0.55rem', fontSize: '0.72rem', fontWeight: 600 }}>{tagById.get(id).name}</span>
                  ))}
                  {someTags.map(id => tagById.get(id) && (
                    <span key={id} title={t('tags.onSome')} style={{ border: '1px dashed var(--border-glass-hover)', borderRadius: '999px', padding: '0.1rem 0.55rem', fontSize: '0.72rem', color: 'var(--text-secondary)' }}>{tagById.get(id).name}</span>
                  ))}
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditingTags(v => !v)} aria-expanded={editingTags}>
                    {t(editingTags ? 'common.close' : 'tags.edit')}
                  </button>
                </div>
                {editingTags && (
                  <TagPicker tags={allTags} value={sharedTags} onChange={saveTags} onCreate={createTag} showToast={showToast} compact />
                )}
              </div>

              {/* Marketplace links. "View on TCGplayer" now means the card's own
                  product page and nothing else — it used to fall back to a name
                  search wearing the same label, which for a Japanese printing
                  reliably found nothing.

                  A search is still offered, as its own action with its own words, so
                  the reader can tell which of the two they are about to get. */}
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                {tcgplayerUrl(activeCard) && (
                  <a
                    href={tcgplayerUrl(activeCard)} target="_blank" rel="noopener noreferrer"
                    className="btn btn-secondary"
                    style={{ flex: 1, minWidth: '140px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem', fontSize: '0.75rem' }}
                  >
                    <ExternalLink size={13} /> {t('inspector.viewOnTcgplayer')}
                  </a>
                )}
                {cardmarketUrl(activeCard) && (
                  <a
                    href={cardmarketUrl(activeCard)} target="_blank" rel="noopener noreferrer"
                    className="btn btn-secondary"
                    style={{ flex: 1, minWidth: '140px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem', fontSize: '0.75rem' }}
                  >
                    <ExternalLink size={13} /> Cardmarket
                  </a>
                )}
                {/* Only shown when there is no direct link — as a fallback the reader
                    chooses, not a substitute presented as the real thing. */}
                {!tcgplayerUrl(activeCard) && !cardmarketUrl(activeCard) && searchUrl(activeCard) && (
                  <a
                    href={searchUrl(activeCard)} target="_blank" rel="noopener noreferrer"
                    className="btn btn-secondary"
                    style={{ flex: 1, minWidth: '140px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem', fontSize: '0.75rem' }}
                  >
                    <Search size={13} /> {t('inspector.searchTcgplayer')}
                  </a>
                )}
              </div>
              {noLinkReason(activeCard) && (
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                  {noLinkReason(activeCard)}
                </div>
              )}

              {/* Price History Area Chart */}
              {customId ? (
                <CustomCardActions key={customId} cardId={customId} showToast={showToast}
                  // This popup holds the row it was opened with: close, and let the view reload it.
                  onChanged={() => { onUpdate?.(); onClose?.(); }} />
              ) : (
                <PriceHistoryChart cardId={activeCard.card_id || activeCard.id} currency={activeCard.price_currency} height={100} defaultRange="30d" />
              )}

              {/* Specifications Details Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem 1rem', background: 'var(--surface-1)', border: '1px solid var(--border-glass)', padding: '0.75rem', borderRadius: 'var(--radius-sm)', fontSize: '0.75rem' }}>
                {/* A slab reports its grade where a raw card reports its condition:
                    they answer the same question, and showing 'Near Mint' for a
                    PSA 9 states an opinion the grader already overruled. */}
                {activeCard.grader && activeCard.grader !== 'Raw' ? (
                  <div><span style={{ color: 'var(--text-muted)' }}>{t('inspector.specGrade')}</span> <span style={{ color: 'var(--accent-yellow)', fontWeight: 700 }}>{activeCard.grader}{activeCard.grade != null ? ` ${activeCard.grade}` : ''}</span></div>
                ) : (
                  <div><span style={{ color: 'var(--text-muted)' }}>{t('inspector.specCondition')}</span> <span style={{ color: 'var(--text-strong)', fontWeight: 600 }}>{conditionLabel(t, activeCard.condition)}</span></div>
                )}
                {activeCard.cert_number && (
                  <div><span style={{ color: 'var(--text-muted)' }}>{t('inspector.specCert')}</span> <span style={{ color: 'var(--text-strong)', fontWeight: 600 }}>{activeCard.cert_number}</span></div>
                )}
                <div><span style={{ color: 'var(--text-muted)' }}>{t('inspector.specPrinting')}</span> <span style={{ color: 'var(--text-strong)', fontWeight: 600 }}>{printingLabel(t, activeCard.printing, activeCard.game || activeCard.supertype)}</span></div>
                <div><span style={{ color: 'var(--text-muted)' }}>{t('inspector.specLanguage')}</span> <span style={{ color: 'var(--text-strong)', fontWeight: 600 }}>{activeCard.language}</span></div>
                {activeCard.supertype && <div><span style={{ color: 'var(--text-muted)' }}>{t('inspector.specSupertype')}</span> <span style={{ color: 'var(--text-strong)', fontWeight: 600 }}>{activeCard.supertype}</span></div>}
                {FLAG_NAMES.some(f => Number(activeCard[f])) && (
                  <div style={{ gridColumn: '1 / -1' }}>
                    <span style={{ color: 'var(--text-muted)' }}>{t('copyFlag.group')}</span>{' '}
                    <span style={{ color: 'var(--text-strong)', fontWeight: 600 }}>{FLAG_NAMES.filter(f => Number(activeCard[f])).map(f => t(`copyFlag.${f}`)).join(', ')}</span>
                  </div>
                )}
              </div>

              {activeCard.sealed_unit_id != null && activeCard.sealed_product_name && (
                <div style={{ display: 'flex', gap: '0.75rem', background: 'var(--surface-1)', border: '1px solid var(--border-glass)', borderRadius: 'var(--radius-sm)', padding: '0.75rem' }}>
                  {activeCard.sealed_product_image_url && (
                    <img
                      src={activeCard.sealed_product_image_url}
                      alt=""
                      style={{ width: '64px', height: '64px', objectFit: 'contain', borderRadius: 'var(--radius-sm)', flexShrink: 0 }}
                    />
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                      {t('inspector.sealedProduct')}
                    </div>
                    <div style={{ color: 'var(--text-strong)', fontWeight: 700, marginTop: '0.15rem' }}>
                      {activeCard.sealed_product_name}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem 0.75rem', color: 'var(--text-secondary)', marginTop: '0.35rem' }}>
                      {activeCard.sealed_product_type && <span>{activeCard.sealed_product_type}</span>}
                      {activeCard.sealed_product_set_name && <span>{activeCard.sealed_product_set_name}</span>}
                      {activeCard.sealed_product_game && <span>{activeCard.sealed_product_game}</span>}
                      {activeCard.sealed_unit_number && <span>{t('inspector.sealedUnit', { n: activeCard.sealed_unit_number })}</span>}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem 0.75rem', color: 'var(--text-muted)', marginTop: '0.3rem' }}>
                      {activeCard.sealed_product_store && <span>{activeCard.sealed_product_store}</span>}
                      {activeCard.sealed_product_date && <span>{activeCard.sealed_product_date}</span>}
                      {activeCard.sealed_product_unit_price != null && <span>{t('inspector.sealedUnitPrice', { price: priceText(activeCard.sealed_product_unit_price) })}</span>}
                    </div>
                    {activeCard.sealed_product_contents_note && (
                      <div style={{ color: 'var(--text-secondary)', marginTop: '0.35rem', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                        {activeCard.sealed_product_contents_note}
                      </div>
                    )}
                    {activeCard.sealed_product_notes && (
                      <div style={{ color: 'var(--text-secondary)', marginTop: '0.35rem', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                        {activeCard.sealed_product_notes}
                      </div>
                    )}
                    {activeCard.sealed_product_id != null && (
                      <a
                        href={`https://www.tcgplayer.com/product/${activeCard.sealed_product_id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ display: 'inline-block', marginTop: '0.4rem', color: 'var(--accent-blue)', fontSize: '0.7rem' }}
                      >
                        {t('inspector.viewSealedProduct')}
                      </a>
                    )}
                  </div>
                </div>
              )}

              <UsedInDecks cardId={activeCard.card_id || activeCard.id} />
              <TradeProvenance card={activeCard} onViewTrade={onViewTrade} onClose={onClose} />

              {onProposeTrade && activeCard.list_type !== 'wishlist' && activeCard.entry_id != null && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    onProposeTrade(activeCard);
                    onClose();
                  }}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}
                >
                  <ArrowLeftRight size={14} />
                  {t('inspector.proposeTrade')}
                </button>
              )}

              {/* Right card, wrong set: re-file these copies under another printing. */}
              {pickingPrinting ? (
                <PrintingPicker card={{ ...activeCard, card_id: activeCard.card_id || activeCard.id }} showToast={showToast}
                  onPick={handleChangePrinting} onCancel={() => setPickingPrinting(false)} />
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setPickingPrinting(true)}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem' }}
                >
                  <Layers size={14} />
                  <span>{isStack ? t('stack.changePrinting', { count: members.length }) : t('scan.changePrinting')}</span>
                </button>
              )}

              {/* Storage Container details (clickable to view in storage) */}
              <div
                role={onViewStorage ? 'button' : undefined}
                tabIndex={onViewStorage ? 0 : undefined}
                onClick={() => onViewStorage && onViewStorage(activeCard)}
                onKeyDown={onViewStorage ? onActivateKey(() => onViewStorage(activeCard)) : undefined}
                style={{
                  display: 'flex', alignItems: 'center', gap: '0.5rem',
                  background: 'rgba(255, 71, 71, 0.03)', padding: '0.65rem 0.75rem',
                  borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)',
                  fontSize: '0.75rem', cursor: onViewStorage ? 'pointer' : 'default',
                  transition: 'background 0.2s'
                }}
                title={onViewStorage ? t('inspector.viewInStorage') : undefined}
              >
                <MapPin size={14} style={{ color: 'var(--accent-red)', flexShrink: 0 }} />
                <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                  <span style={{ color: 'var(--text-muted)' }}>{t('inspector.locationLabel')} </span>
                  <strong style={{ color: 'var(--text-strong)' }}>
                    {activeCard.location_name ? `${activeCard.location_name}${activeCard.location_type ? ` (${activeCard.location_type})` : ''}` : t('bulk.unassignedPile')}
                  </strong>
                  {activeCard.location_name && activeCard.compartment_display_label && (
                    <span style={{ color: 'var(--text-secondary)' }}>
                      {` • ${activeCard.compartment_display_label}`}
                      {getSlotNumber(activeCard) !== null ? ` • ${t('wizard.slot', { slot: getSlotNumber(activeCard) })}` : ''}
                    </span>
                  )}
                </div>
              </div>

              {activeCard.notes && (
                <div style={{ background: 'var(--surface-2)', border: '1px solid var(--border-glass)', borderRadius: 'var(--radius-sm)', padding: '0.6rem 0.75rem', fontSize: '0.8rem', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                  {activeCard.notes}
                </div>
              )}

              <CopyHistory entryId={targetEntryId} game={activeCard.game || activeCard.supertype} />

              {/* Deleting from a stack asks which: the popup used to delete one copy of
                  four with a confirm that read like it meant the card. */}
              {deleteChoice && (
                <div role="alertdialog" aria-label={t('stack.deleteWhich')} style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', border: '1px solid var(--accent-red)', borderRadius: 'var(--radius-sm)', padding: '0.7rem' }}>
                  <strong style={{ fontSize: '0.85rem', color: 'var(--text-strong)' }}>{t('stack.deleteWhich')}</strong>
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteCopies(false)}>{t('stack.deleteOne')}</button>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteCopies(true)}>{t('stack.deleteAll', { count: members.length })}</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeleteChoice(false)}>{t('common.cancel')}</button>
                  </div>
                </div>
              )}

              {sellChoice && (
                <div role="alertdialog" aria-label={t('stack.sellWhich')} style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', border: '1px solid var(--accent-yellow)', borderRadius: 'var(--radius-sm)', padding: '0.7rem' }}>
                  <strong style={{ fontSize: '0.85rem', color: 'var(--text-strong)' }}>{t('stack.sellWhich')}</strong>
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => sellCopies([pickOne()].filter(Boolean))}>{t('stack.sellOne')}</button>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => sellCopies(members)}>{t('stack.sellAll', { count: members.length })}</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSellChoice(false)}>{t('common.cancel')}</button>
                  </div>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{t('stack.sellSomeHint')}</span>
                </div>
              )}

              {/* Main Actions Row: Edit Card + Icon buttons for Favorite & Delete */}
              <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.25rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => startEdit()}>
                  {isStack ? t('stack.editAll', { count: members.length }) : t('inspector.editCard')}
                </button>

                {!customId && (
                  <AddToDeckSelect
                    onAdd={handleAddToDeck}
                    placeholder={t('inspector.addToDeck')}
                    style={{ fontSize: '0.8rem', padding: '0.45rem 0.5rem', maxWidth: '140px' }}
                  />
                )}
                <WishlistHeart
                  card={{ id: activeCard.card_id || activeCard.id, name: activeCard.name }}
                  showToast={showToast}
                  variant="button"
                  size={14}
                />
                <AddToListSelect
                  cardIds={[activeCard.card_id || activeCard.id]}
                  game={activeCard.game}
                  showToast={showToast}
                  style={{ fontSize: '0.8rem', padding: '0.45rem 0.5rem', maxWidth: '140px' }}
                />

                <button
                  type="button"
                  className={`btn ${favorite === 1 ? 'btn-primary' : 'btn-secondary'} btn-icon-only`}
                  style={{ borderRadius: 'var(--radius-sm)', padding: '0.6rem', ...(favorite === 1 ? { backgroundColor: 'rgba(250,204,21,0.2)', color: 'var(--accent-yellow)', border: '1px solid var(--accent-yellow-glow)' } : {}) }}
                  onClick={() => handleQuickToggle('favorite', favorite === 1 ? 0 : 1)}
                  title={t(favorite === 1 ? 'inspector.unfavorite' : 'inspector.favorite')}
                  aria-label={t(favorite === 1 ? 'inspector.unfavorite' : 'inspector.favorite')}
                >
                  <Star size={16} fill={favorite === 1 ? 'currentColor' : 'none'} />
                </button>

                <button
                  type="button"
                  className="btn btn-secondary btn-icon-only"
                  style={{ borderRadius: 'var(--radius-sm)', padding: '0.6rem' }}
                  onClick={handleSell}
                  title={t('sale.sellCard')}
                  aria-label={t('sale.sellCard')}
                >
                  <HandCoins size={16} />
                </button>

                <button
                  type="button"
                  className="btn btn-danger btn-icon-only"
                  style={{ borderRadius: 'var(--radius-sm)', padding: '0.6rem' }}
                  onClick={handleDelete}
                  title={t('inspector.deleteCard')}
                  aria-label={t('inspector.deleteCard')}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </>
          )}
        </div>
    </Modal>

      {isFullScreen && (
        <CardImageZoom card={faceCard} onClose={() => setIsFullScreen(false)} />
      )}
      {selling && (
        <SellCopiesDialog entryIds={selling} showToast={showToast}
          onDone={afterSale} onClose={() => setSelling(null)} />
      )}
    </>
  );
}

export default CardInspectorModal;
