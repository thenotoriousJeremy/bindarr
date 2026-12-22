import { useState, useEffect, useCallback, useRef } from 'react';
// Loaded on the first ultra-rare, so the scanner's chunk does not carry it.
const confetti = (options) => import('canvas-confetti').then(m => m.default(options)).catch(() => {});
import { getCardDisplayName } from '../../utils/langHelper';
import { langName, langCode } from '../../utils/languages';
import { printingLabel } from '../../utils/cardOptions';
import { guessPrinting, initialFinishCounts, finishAdds, copiesIn, mergeAddResults, finishSummary } from '../../utils/addFlow';
import { apiErrorText } from '../../utils/apiError';
import { sendJson } from '../../utils/request';
import { rankByScore } from './scanDecision';

// What happens to a card once the scanner has named it: filed straight away
// (auto-add, with or without a countdown to cancel), offered in the add drawer to
// adjust first, or questioned as a possible duplicate. Moved out of CameraScanner
// unchanged.
//
// From the scanner: rearm() makes auto-scan act on the next card in frame;
// ensureCamera() reopens the camera if it is not running; setScanMatches and
// setShowAllMatches drive the match picker, which the add drawer can return to.
export function useAddFlow({
  t, showToast, onAddSuccess, signal, scanGame, scanLang,
  setRecentScans, setScanMatches, setShowAllMatches,
  lastScanImgRef, lastScanCroppedRef, lastAddedIdRef, resolvedDupIdRef,
  rearm, ensureCamera,
}) {
  // Drawer states
  const [selectedCard, setSelectedCard] = useState(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [autoAddCountdown, setAutoAddCountdown] = useState(null);
  const [autoAddTargetCard, setAutoAddTargetCard] = useState(null);
  // The rest of the ORB list, shown beside the countdown. Scanning a whole set
  // means many near-identical cards, and the one in hand is regularly not ORB's
  // first pick — so the runners-up stay one tap away instead of requiring an undo.
  const [autoAddAlternatives, setAutoAddAlternatives] = useState([]);
  // The last scan's full candidate list, kept after the picker closes so the
  // add drawer can go back to it. openQuickAdd clears scanMatches, which is why
  // reaching the alternatives from the drawer was impossible.
  const [lastMatches, setLastMatches] = useState([]);
  // True while the "different printing" lookup is in flight.
  const [findingPrintings, setFindingPrintings] = useState(false);
  // Tap the countdown popup to pause auto-add and tweak these before adding
  // (slower tiers only — Turbo adds instantly with no overlay).
  const [autoAddEditing, setAutoAddEditing] = useState(false);
  const [autoAddCond, setAutoAddCond] = useState('Near Mint');
  const [autoAddPrint, setAutoAddPrint] = useState('Normal');
  // Duplicate-scan confirm: set to the repeat-matched card; dupQty = copies to add.
  const [dupConfirmCard, setDupConfirmCard] = useState(null);
  const [dupQty, setDupQty] = useState(1);

  // Form states. The drawer counts copies per finish (FinishQuantities), so one
  // add can be a normal and a reverse holo of the card in hand.
  const [finishCounts, setFinishCounts] = useState({});
  const [condition, setCondition] = useState('Near Mint');
  // Language of the copy being added. Defaults to whatever is being scanned, so a
  // Japanese run does not have to be corrected card by card.
  const [language, setLanguage] = useState(() => langName(scanLang));
  useEffect(() => { setLanguage(langName(scanLang)); }, [scanLang]);
  // Blank: not said, so the server records the copy's value that day as its price
  // paid (the owner's default) instead of 0.
  const [purchasePrice, setPurchasePrice] = useState('');
  // The drawer card's game, which decides the finishes it offers.
  const drawerGame = selectedCard?.game || scanGame;
  // The drawer's add is running (a ref for the guard, state for the button).
  const drawerBusy = useRef(false);
  const [drawerAdding, setDrawerAdding] = useState(false);

  // What language a scanned copy gets filed as.
  //
  // A NON-English card row wins: that is a real localized printing and it knows
  // what it is. An English row does not, because an English row is also what a
  // fallback match returns — the English catalog identifies a Japanese card by its
  // artwork and hands back the English printing, and filing that as an English
  // copy contradicts both the card in your hand and the language you chose to scan
  // in. The row stays the English printing (it is the only one the provider could
  // give us); the COPY is recorded in the language being scanned.
  // Memoized on scanLang alone (all it reads), because the panels call it while
  // rendering and a new identity every render would re-render them every time.
  const addLanguage = useCallback((card) => {
    const own = card?.language;
    return own && langCode(own) !== 'en' ? own : langName(scanLang);
  }, [scanLang]);

  const dismissDupConfirm = () => {
    setDupConfirmCard(null);
    resolvedDupIdRef.current = null;
  };
  // Cancel, Back or Esc on the auto-add popup: drop the card and re-arm.
  const cancelAutoAdd = () => {
    setAutoAddTargetCard(null);
    setAutoAddCountdown(null);
    setAutoAddAlternatives([]);
    setAutoAddEditing(false);
    rearm();
    showToast(t('scan.autoAddCancelled'));
  };

  const autoAddCard = async (card, qty = 1, overrides = null) => {
    // Mark the dup guard BEFORE the await: a fast cooldown can fire the next
    // capture before this POST resolves, and a match of the same card must hit
    // the duplicate path instead of auto-adding a second time.
    lastAddedIdRef.current = card.id;
    try {
      const autoPrinting = overrides?.printing || ((card.rarity || '').toLowerCase().includes('holo') ? 'Holofoil' : 'Normal');
      const autoCondition = overrides?.condition || 'Near Mint';
      // See addLanguage: a localized printing files as itself, an English row files
      // as the language being scanned. Auto-add used to hard-code English, and then
      // to take the row's language unconditionally — which filed every fallback
      // match as an English copy no matter what the user was scanning.
      const autoLanguage = overrides?.language || addLanguage(card);
      const response = await fetch('/api/collection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          card_id: card.id,
          quantity: qty,
          condition: autoCondition,
          printing: autoPrinting,
          language: autoLanguage,
          // No price paid: the owner's default applies (Settings → Valuation), the
          // copy's value that day by its finish and condition, or none when they
          // turned that off. It used to send the Near Mint price of the finish
          // whatever the condition, and whatever the setting.
          location_id: null
        })
      });

      if (response.ok) {
        const data = await response.json();
        const qtyLabel = qty > 1 ? `${qty}× ` : '';
        const placementLabel = data.placement?.label || null;
        const cardDisplayName = getCardDisplayName(card.name, autoLanguage, card.printed_name);
        // Each copy is filed on its own; one with no room stays in Unsorted (`unplaced`).
        if (placementLabel && data.unplaced > 0) {
          showToast(t('scan.addedSomeUnplaced', { qty: qtyLabel, name: cardDisplayName, place: placementLabel, count: data.unplaced }));
        } else if (placementLabel) {
          showToast(t('scan.addedTo', { qty: qtyLabel, name: cardDisplayName, place: placementLabel }));
        } else if (data.container_full) {
          showToast(t('scan.addedFull', { qty: qtyLabel, name: cardDisplayName }));
        } else {
          showToast(t('scan.autoAdded', { qty: qtyLabel, name: cardDisplayName, set: card.set_name }));
        }

        // Append to recent scans history log. entry_id (the last inserted row)
        // lets the recent-scans price splitter target these exact entries and the
        // inspector edit/delete the entry; member_ids (every row this add made)
        // is what the tile's quantity stands for. Carry the entry fields it was saved with.
        setRecentScans(prev => [{
          ...card, card_id: card.id, placementLabel, entry_id: data.id, member_ids: data.ids,
          quantity: qty, condition: autoCondition, printing: autoPrinting,
          language: autoLanguage, purchase_price: null, location_id: null,
        }, ...prev].slice(0, 10));
        learnPaid([data.id]);

        // Brief confetti blast for ultra-rares
        const rarity = (card.rarity || '').toLowerCase();
        if (rarity.includes('secret') || rarity.includes('ultra') || (card.price_trend || 0) > 15) {
          confetti({ particleCount: 50, spread: 40, origin: { y: 0.8 } });
        }

        onAddSuccess(); // Refresh stats
      } else {
        showToast(t('scan.errAutoAdd', { name: getCardDisplayName(card.name, autoLanguage, card.printed_name) }));
        signal('error');
      }
    } catch (err) {
      console.error('Auto-add error:', err);
      showToast(t('scan.errAutoAddGeneric'));
      signal('error');
    }
  };

  // Auto-Add Countdown Effect
  useEffect(() => {
    let intervalId;
    if (autoAddEditing) {
      // Paused for manual edit: freeze the countdown, don't fire.
    } else if (autoAddCountdown !== null && autoAddCountdown > 0) {
      intervalId = setInterval(() => {
        setAutoAddCountdown(prev => prev - 1);
      }, 1000);
    } else if (autoAddCountdown === 0 && autoAddTargetCard) {
      const cardToTrigger = autoAddTargetCard;
      setAutoAddTargetCard(null);
      setAutoAddCountdown(null);
      setAutoAddAlternatives([]);   // the choice is made; don't leak it to the next card
      autoAddCard(cardToTrigger);
    }
    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoAddCountdown, autoAddTargetCard, autoAddEditing]);

  const openQuickAdd = (card) => {
    setScanMatches([]);
    setSelectedCard(card);
    setPurchasePrice('');
    // One copy of the finish the rarity suggests; the steppers add the others.
    const game = card.game || scanGame;
    setFinishCounts(initialFinishCounts(game, guessPrinting(card, game)));
    setLanguage(addLanguage(card));
    setIsDrawerOpen(true);
  };

  const handleLanguageChange = async (newLang) => {
    setLanguage(newLang);
    if (!selectedCard) return;
    try {
      const targetGame = selectedCard.game || scanGame;
      const resp = await fetch(`/api/cards/${encodeURIComponent(selectedCard.id)}/printing?lang=${encodeURIComponent(newLang)}&game=${encodeURIComponent(targetGame)}`);
      if (resp.ok) {
        const localized = await resp.json();
        if (localized && localized.id) {
          setSelectedCard(prev => (prev ? { ...prev, ...localized, language: newLang } : { ...localized, language: newLang }));
          return;
        }
      }
    } catch (e) {
      console.warn('Could not switch to localized printing:', e);
    }
    setSelectedCard(prev => (prev ? { ...prev, language: newLang } : prev));
  };

  const closeDrawer = () => {
    setIsDrawerOpen(false);
    setSelectedCard(null);
    setScanMatches([]);
    setFinishCounts({});
    setCondition('Near Mint');
    setLanguage(langName(scanLang));
    setPurchasePrice('');
    rearm();
    // Restart camera on close only if stream was stopped
    ensureCamera();
  };

  // "Change printing"
  //
  // Visual scanning matches artwork, but the same illustration is reprinted across sets.
  // This asks for every printing of this card's name across sets, sorted by visual match to the scan.
  const findOtherPrintings = async () => {
    if (!selectedCard || findingPrintings) return;
    setFindingPrintings(true);
    try {
      const searchGame = selectedCard.game || scanGame;
      const searchLang = scanLang;
      const p = new URLSearchParams({
        game: searchGame,
        lang: searchLang,
        name: selectedCard.name,
        prints: '1',
        scope: 'internet',
      });
      const hasImage = lastScanImgRef.current;
      const res = hasImage
        ? await fetch('/api/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              game: searchGame,
              lang: searchLang,
              name: selectedCard.name,
              prints: '1',
              scope: 'internet',
              image: lastScanImgRef.current,
              cropped: lastScanCroppedRef.current,
            }),
          })
        : await fetch(`/api/search?${p.toString()}`);
      const raw = res.ok ? await res.json() : [];
      const found = rankByScore(raw);
      if (found.length <= 1) {
        showToast(t('scan.noOtherPrintings'));
        return;
      }
      setLastMatches(found);
      closeDrawer();
      setScanMatches(found);
      setShowAllMatches(true);
    } catch {
      showToast(t('scan.noOtherPrintings'));
    } finally {
      setFindingPrintings(false);
    }
  };

  // A price paid the server filled in (the owner's default: the copy's value that
  // day) reaches the tiles after the fact, so the inspector a tile opens shows what
  // is stored rather than nothing; nothing waits for it.
  const learnPaid = (ids) => {
    const wanted = ids.filter(id => id != null);
    if (!wanted.length) return;
    sendJson('/api/collection/lookup', 'POST', { entry_ids: wanted })
      .then(({ data: rows }) => {
        const paidOf = new Map((Array.isArray(rows) ? rows : []).map(r => [r.entry_id, r.purchase_price]));
        setRecentScans(prev => prev.map(tile => (paidOf.has(tile.entry_id) ? { ...tile, purchase_price: paidOf.get(tile.entry_id) } : tile)));
      })
      .catch(() => { /* the tile keeps a blank price; the copy itself is fine */ });
  };

  // The drawer's add: one request per finish with a count above 0, in turn. Each
  // becomes its own tile in the recent strip, so its finish shows there and it can
  // be edited or deleted on its own. One add at a time: a second tap while the
  // requests run would add everything twice.
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedCard || drawerBusy.current) return;
    drawerBusy.current = true;
    setDrawerAdding(true);
    try {
      await addFromDrawer();
    } finally {
      drawerBusy.current = false;
      setDrawerAdding(false);
    }
  };

  const addFromDrawer = async () => {
    const card = selectedCard;
    const adds = finishAdds(finishCounts, drawerGame);
    if (adds.length === 0) { showToast(t('addFlow.noCopies')); return; }
    const paid = String(purchasePrice ?? '').trim();

    const done = [];
    const results = [];
    let failure = null;
    for (const add of adds) {
      try {
        const { data } = await sendJson('/api/collection', 'POST', {
          card_id: card.id,
          quantity: add.quantity,
          condition,
          printing: add.printing,
          language,
          // Left out when blank, so the owner's default applies (see above).
          purchase_price: paid === '' ? undefined : parseFloat(paid),
          location_id: null
        });
        done.push(add);
        results.push(data || {});
        const placementLabel = data?.placement?.label || null;
        // Append to recent scans history. Carry entry_id + saved fields so the
        // strip supports tap-to-edit / long-press-delete like the auto-add path.
        setRecentScans(prev => [{
          ...card, card_id: card.id, placementLabel, entry_id: data?.id, member_ids: data?.ids,
          quantity: add.quantity, condition, printing: add.printing, language,
          purchase_price: paid === '' ? null : parseFloat(paid), location_id: null,
        }, ...prev].slice(0, 10));
      } catch (err) {
        console.error(err);
        failure = err;
        break;
      }
    }

    const why = failure ? apiErrorText(t, failure.body, failure.body ? 'search.errAddCard' : 'scan.errSaveCard') : null;
    if (done.length === 0) { showToast(why); return; }

    // A blank price paid was filled in by the server (learnPaid).
    if (paid === '') learnPaid(results.map(r => r.id));

    const added = mergeAddResults(results);
    const placementLabel = added.placement?.label || null;
    const cardDisplayName = getCardDisplayName(card.name, language, card.printed_name);
    const finishes = finishSummary(done, (p) => printingLabel(t, p, drawerGame));
    if (failure) {
      showToast(t('addFlow.addedThenFailed', { name: cardDisplayName, finishes, error: why }));
    } else if (placementLabel) {
      showToast(t('scan.addedToPlain', { name: cardDisplayName, place: placementLabel }));
    } else if (added.container_full) {
      showToast(t('scan.addedFullPlain', { name: cardDisplayName }));
    } else if (done.length > 1) {
      showToast(t('addFlow.addedFinishes', { name: cardDisplayName, finishes }));
    } else {
      showToast(t('search.addedToCollection', { name: cardDisplayName }));
    }

    const rarity = (card.rarity || '').toLowerCase();
    const price = card.price_trend || 0;
    if (rarity.includes('holo') || rarity.includes('secret') || rarity.includes('ultra') || price > 10) {
      confetti({
        particleCount: 150,
        spread: 80,
        origin: { y: 0.6 }
      });
    }

    onAddSuccess();
    closeDrawer();
  };

  return {
    selectedCard, isDrawerOpen, openQuickAdd, closeDrawer, handleSubmit, handleLanguageChange,
    finishCounts, setFinishCounts, drawerGame, drawerCopies: copiesIn(finishCounts), drawerAdding,
    condition, setCondition, language, setLanguage,
    purchasePrice, setPurchasePrice, lastMatches, setLastMatches, findingPrintings, findOtherPrintings,
    autoAddCountdown, setAutoAddCountdown, autoAddTargetCard, setAutoAddTargetCard,
    autoAddAlternatives, setAutoAddAlternatives, autoAddEditing, setAutoAddEditing,
    autoAddCond, setAutoAddCond, autoAddPrint, setAutoAddPrint, autoAddCard, cancelAutoAdd,
    dupConfirmCard, setDupConfirmCard, dupQty, setDupQty, dismissDupConfirm,
    addLanguage,
  };
}
