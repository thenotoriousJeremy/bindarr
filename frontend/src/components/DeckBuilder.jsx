import { useState, useEffect, useRef, memo } from 'react';
import { X } from 'lucide-react';
import { useShownTrigger } from '../utils/useShownTrigger';
import { shuffleArray } from '../utils/shuffle';
import { translateJapaneseName, loadNameDictionaries, hasJapaneseText } from '../utils/langHelper';
import { displayName } from '../utils/languages';
import CheckoutWizardModal from './CheckoutWizardModal';
import { syntaxErrorText } from '../utils/scryfallSyntax';
import { useTabParam, setTabParam } from '../utils/router';
import { useAdoptGame } from '../utils/useAdoptGame';
import Modal from './Modal';
import CardImage from './CardImage';
import GoneThing from './GoneThing';
import { useT } from '../utils/i18n';
import { rulesFor, copyLimit, isOutsideDeck, isSideboard } from '../utils/deckRules';
import { deckCardUndo, trashUndo, undoToast } from '../utils/undo';
import { failureText } from '../utils/apiError';
import { fetchJson, sendJson } from '../utils/request';
import { deckCountByName } from './deck/deckHelpers';
import { useNewDeckForm } from './deck/useNewDeckForm';
import DeckList from './deck/DeckList';
import DeckEditor from './deck/DeckEditor';
import DeckCreateDialog from './deck/DeckCreateDialog';
import DeckSimulatorDialog from './deck/DeckSimulatorDialog';
import DeckExportDialog from './deck/DeckExportDialog';
import DeckImportDialog from './deck/DeckImportDialog';
import { ownedCardsUrl, groupOwnedCards } from './deck/ownedCards';

// The deck builder: owns the deck list, the open deck and every handler that
// changes them, and picks the view the URL asks for. The views and dialogs it
// draws live in ./deck.
function DeckBuilder({ showToast, statsTrigger, active = true, onUpdate }) {
  const { t } = useT();
  const [decks, setDecks] = useState([]);
  const [activeDeck, setActiveDeck] = useState(null);
  const [loading, setLoading] = useState(true);
  const [decksLoaded, setDecksLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [viewMode, setViewMode] = useState('list'); // 'list' or 'detail'
  // The open deck is in the URL (/decks/:id), so Back/Forward, a reload and a
  // link all open it; the list's clicks and the close button only change the URL.
  const deckParam = useTabParam('deckbuilder');
  const openDeck = (id) => setTabParam('deckbuilder', id);
  const [gone, setGone] = useState(null); // the address names a deck that is not there
  
  // Deck View & Display Modes
  const [cardDisplayMode, setCardDisplayMode] = useState('list'); // 'list' | 'grid'
  const [deckCardSortBy, setDeckCardSortBy] = useState('type');
  const [previewCard, setPreviewCard] = useState(null);

  // Deck Creation States (useNewDeckForm; the constants are in deck/deckHelpers).
  const newDeckForm = useNewDeckForm();
  const { setShowCreateModal } = newDeckForm;
  const [deckDraft, setDeckDraft] = useState(null);
  
  // Card Search States inside editor
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  // Which board the card search adds to: 'main' or 'side' (the sideboard).
  const [addBoard, setAddBoard] = useState('main');

  // Deck Selection Menu Controls
  const [deckSearchTerm, setDeckSearchTerm] = useState('');
  const [deckStatusFilter, setDeckStatusFilter] = useState('all'); // 'all' | 'ready' | 'in_progress' | 'in_play'
  const [deckSortBy, setDeckSortBy] = useState('created_desc'); // 'created_desc' | 'created_asc' | 'name_asc' | 'cards_desc'
  const [deckSelectionViewMode, setDeckSelectionViewMode] = useState('table'); // 'grid' | 'table'

  // Draw Simulator States
  const [showSimulator, setShowSimulator] = useState(false);
  const [simulatorDeck, setSimulatorDeck] = useState([]);
  const [hand, setHand] = useState([]);
  const [prizeCards, setPrizeCards] = useState([]);
  const [mulliganCount, setMulliganCount] = useState(0);

  // Import / Export Modals
  const [showImportModal, setShowImportModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportFormat, setExportFormat] = useState(null); // null = auto by deck game
  const [importText, setImportText] = useState('');
  const [importComparison, setImportComparison] = useState(null);
  const [comparingImport, setComparingImport] = useState(false);

  // Checkout States
  const [checkingOut, setCheckingOut] = useState(false);
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [checkoutLocations, setCheckoutLocations] = useState([]);
  const [checkoutMode, setCheckoutMode] = useState('checkout'); // 'checkout' | 'checkin'
  const [checkoutDeckId, setCheckoutDeckId] = useState(null); // deck the open modal acts on
  const [deckCardLocations, setDeckCardLocations] = useState({});

  // True while an add/qty write is in flight. Blocks overlapping clicks that
  // would otherwise each compute a new quantity from the same stale render and
  // clobber one another (last-writer-wins on the server upsert).
  const [savingCard, setSavingCard] = useState(false);


  useEffect(() => {
    fetchDecks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cards added, moved or removed in another tab change what each deck owns and
  // where its copies are, so refresh the list and the open deck once this tab is
  // shown after such a change (statsTrigger, held while hidden).
  const shownTrigger = useShownTrigger(statsTrigger, active);
  const lastTrigger = useRef(shownTrigger);
  const ownBump = useRef(false);
  useEffect(() => {
    if (lastTrigger.current === shownTrigger) return;
    lastTrigger.current = shownTrigger;
    if (ownBump.current) { ownBump.current = false; return; }
    fetchDecks({ quiet: true });
    if (viewMode === 'detail' && activeDeck) loadDeckDetails(activeDeck.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch on the trigger only
  }, [shownTrigger]);

  // A change made here that the other tabs show (a checkout or return, adding a
  // deck's cards to the collection): App bumps statsTrigger for them. The bump
  // comes back here too; `refreshed` says this tab already reloaded what it
  // needs, so it is not fetched twice.
  const notifyChanged = (refreshed = false) => {
    if (!onUpdate) {
      if (!refreshed && activeDeck) loadDeckDetails(activeDeck.id);
      return;
    }
    ownBump.current = refreshed;
    onUpdate();
  };

  // Waits for the deck list, which carries the checkout status loadDeckDetails
  // merges in. A deck that is not there (deleted, someone else's) says so
  // and offers it back from the trash; one that will not load closes again.
  useEffect(() => {
    if (!decksLoaded) return;
    if (deckParam == null) {
      if (viewMode === 'detail') {
        setViewMode('list');
        setActiveDeck(null);
        fetchDecks();
      }
      return;
    }
    if (viewMode === 'detail' && activeDeck && String(activeDeck.id) === deckParam) return;
    // Another deck opens adding to its main deck, and with nothing searched for: what
    // was found for the last one can be of another game.
    setAddBoard('main');
    setSearchQuery('');
    setSearchResults([]);
    setGone(null);
    loadDeckDetails(Number(deckParam)).then(ok => {
      if (ok === null) setGone(deckParam);
      else if (!ok) setTabParam('deckbuilder', null, { replace: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deckParam, decksLoaded]);

  // quiet: a refresh behind a list already on screen, without the spinner.
  const fetchDecks = async ({ quiet = false } = {}) => {
    try {
      if (!quiet) setLoading(true);
      const { data } = await fetchJson('/api/decks');
      setDecks(data);
      setLoadFailed(false);
    } catch (err) {
      setLoadFailed(true);
      showToast(failureText(t, err, 'deck.errLoadDecks'), { error: true });
    } finally {
      setLoading(false);
      setDecksLoaded(true);
    }
  };

  const handleSaveDeckProperties = async () => {
    if (!activeDeck || !deckDraft?.name.trim()) return;
    const target_size = parseInt(deckDraft.target_size, 10) || 60;
    try {
      const { data } = await sendJson(`/api/decks/${activeDeck.id}`, 'PUT', { ...deckDraft, target_size });
      setActiveDeck(deck => ({ ...deck, ...deckDraft, name: deckDraft.name.trim(), target_size }));
      setDeckDraft(null);
      fetchDecks();
      showToast(data.message);
      // Accepting any printing (or not) changes which copies count as owned.
      if (!!deckDraft.any_printing !== !!activeDeck.any_printing) await loadDeckDetails(activeDeck.id);
    } catch (err) {
      showToast(failureText(t, err, 'deck.errSave'), { error: true });
    }
  };

  // Where each of a deck's cards is kept, or null when that cannot be read: the
  // deck still opens, or is checked out, without it.
  const fetchDeckLocations = (deckId) => fetchJson(`/api/decks/${deckId}/locations`)
    .then(({ data }) => data, (err) => { console.error(err); return null; });

  const loadDeckDetails = async (deckId) => {
    try {
      setLoading(true);
      const [{ data }, locations] = await Promise.all([fetchJson(`/api/decks/${deckId}`), fetchDeckLocations(deckId)]);
      setDeckCardLocations(Object.fromEntries((locations || []).map(({ card_id, locations: cardLocations }) => [card_id, cardLocations])));
      // Also get checkout status from deck list
      const deckMeta = decks.find(d => d.id === deckId);
      setActiveDeck({ ...data, checked_out: deckMeta?.checked_out || 0, checked_out_at: deckMeta?.checked_out_at || null });
      setViewMode('detail');
      return true;
    } catch (err) {
      if (err.status === 404) return null;
      showToast(failureText(t, err, 'deck.errLoadDetails'), { error: true });
      return false;
    } finally {
      setLoading(false);
    }
  };

  // The deck's row for a card in one board ('main' or 'side'), and all its copies
  // in both: the copies owned and the copy limit are shared between the boards.
  const deckRow = (cardId, board) => activeDeck?.cards.find(c => c.id === cardId && (isSideboard(c) ? 'side' : 'main') === board);
  const copiesInDeck = (cardId) => (activeDeck?.cards || []).filter(c => c.id === cardId).reduce((n, c) => n + c.quantity, 0);

  // One change to the open deck's cards, then the deck as the server has it now,
  // or why the change was refused. savingCard holds the next one until then.
  const saveCard = async (path, method, body, { done, failed }) => {
    setSavingCard(true);
    try {
      await sendJson(`/api/decks/${activeDeck.id}/cards${path}`, method, body);
      if (done) showToast(done);
      await loadDeckDetails(activeDeck.id);
    } catch (err) {
      showToast(failureText(t, err, failed), { error: true });
    } finally {
      setSavingCard(false);
    }
  };

  const handleAddCardToDeck = async (card, board = addBoard) => {
    if (!activeDeck || savingCard) return;

    // Find if card already exists in deck
    const existing = deckRow(card.id, board);
    const newQty = existing ? existing.quantity + 1 : 1;

    await saveCard('', 'POST', { card_id: card.id, quantity: newQty, board }, {
      done: t(board === 'side' ? 'deck.addedCardSide' : 'deck.addedCard', { name: displayName(card) }),
      failed: 'inspector.errAddDeck',
    });
  };

  // A card's count in one board: 'main', or 'side' for the sideboard.
  const handleUpdateCardQty = async (cardId, newQty, board = 'main') => {
    if (!activeDeck || savingCard) return;

    // Guard against NaN/garbage from a manual quantity input before it reaches
    // the server as an invalid quantity.
    if (!Number.isFinite(newQty)) return;

    if (newQty <= 0) {
      handleRemoveCard(cardId, board);
      return;
    }

    // Check limits on increment: the copies owned go to both boards.
    const card = deckRow(cardId, board);
    if (card && newQty > card.quantity) {
      if (copiesInDeck(cardId) - card.quantity + newQty > (card.owned_qty || 0)) {
        showToast(t('deck.errOwnedLimit', { count: card.owned_qty, name: displayName(card) }), { error: true });
        return;
      }

      if (atCopyLimit(card)) {
        showToast(copyLimitText(card));
        return;
      }
    }

    await saveCard('', 'POST', { card_id: cardId, quantity: newQty, board }, { failed: 'deck.errQuantity' });
  };

  // Mark or unmark a card as the deck's commander. Legality is reported in Deck
  // Health, not enforced: a command zone is built one card at a time.
  const handleToggleCommander = async (card) => {
    if (!activeDeck || savingCard) return;
    await saveCard(`/${encodeURIComponent(card.id)}/commander`, 'PUT', { commander: !card.is_commander }, { failed: 'deck.errCommander' });
  };

  // Move one copy of a deck card between the main deck and the sideboard. The
  // copies owned and the copy limit count both boards, so nothing is checked.
  const handleMoveCard = async (card) => {
    if (!activeDeck || savingCard) return;
    const from = isSideboard(card) ? 'side' : 'main';
    const to = from === 'side' ? 'main' : 'side';
    await saveCard(`/${encodeURIComponent(card.id)}/move`, 'POST', { from, to, quantity: 1 }, {
      done: t(to === 'side' ? 'deck.movedToSideboard' : 'deck.movedToMain', { name: displayName(card) }),
      failed: 'deck.errMove',
    });
  };

  const handleRemoveCard = async (cardId, board = 'main') => {
    if (!activeDeck) return;
    const deckId = activeDeck.id;
    const undo = deckCardUndo(deckId, deckRow(cardId, board));

    try {
      await sendJson(`/api/decks/${deckId}/cards/${encodeURIComponent(cardId)}${board === 'side' ? '?board=side' : ''}`, 'DELETE');
      showToast(t('deck.cardRemoved'), undoToast(undo, { showToast, t, onDone: () => loadDeckDetails(deckId) }));
      loadDeckDetails(deckId);
    } catch (err) {
      showToast(failureText(t, err, 'loc.errRemoveCard'), { error: true });
    }
  };

  const handleDeleteDeck = async (deckId, name) => {
    try {
      const { data } = await sendJson(`/api/decks/${deckId}`, 'DELETE');
      showToast(t('toast.deleted', { name }), undoToast(trashUndo(data), { showToast, t, onDone: () => fetchDecks({ quiet: true }) }));
      fetchDecks();
    } catch (err) {
      showToast(failureText(t, err, 'deck.errDelete'), { error: true });
    }
  };

  const handleSearchCards = async (e, forceBrowse = false) => {
    if (e) e.preventDefault();
    try {
      setSearching(true);
      if (forceBrowse || !searchQuery.trim()) {
        const { data } = await fetchJson(ownedCardsUrl(deckGame));
        setSearchResults(groupOwnedCards(data));
      } else {
        // The name maps are fetched on first use; a Japanese query waits for them.
        if (deckGame !== 'mtg' && hasJapaneseText(searchQuery)) await loadNameDictionaries().catch(() => {});
        const finalQuery = deckGame === 'mtg' ? searchQuery : (translateJapaneseName(searchQuery) || searchQuery);
        const { data } = await fetchJson(`/api/search?name=${encodeURIComponent(finalQuery)}&scope=collection&game=${deckGame}`);
        setSearchResults(data);
      }
    } catch (err) {
      // Magic's box takes Scryfall syntax; a query it cannot use says why.
      if (err.status === 400 && err.body?.code) showToast(syntaxErrorText(t, err.body), { error: true });
      else if (err.status === 429) showToast(t('deck.errRateLimit'), { error: true });
      else { console.error(err); showToast(t('deck.errSearch'), { error: true }); }
    } finally {
      setSearching(false);
    }
  };

  // --- CHECKOUT / RETURN ---
  // The guide to where a deck's cards are: to fetch them from, or put them back.
  const openGuide = (mode, deckId, locations) => {
    if (!locations) return;
    setCheckoutLocations(locations);
    setCheckoutMode(mode);
    setCheckoutDeckId(deckId);
    setShowCheckoutModal(true);
  };

  const handleCheckout = async (deck = null) => {
    const targetDeck = deck || activeDeck;
    if (!targetDeck) return;
    try {
      setCheckingOut(true);
      await sendJson(`/api/decks/${targetDeck.id}/checkout`, 'PUT');
      showToast(t('deck.checkedOut', { name: targetDeck.name }));
      if (activeDeck && activeDeck.id === targetDeck.id) {
        setActiveDeck(prev => ({ ...prev, checked_out: 1, checked_out_at: new Date().toISOString() }));
      }
      fetchDecks();
      notifyChanged(true);
      openGuide('checkout', targetDeck.id, await fetchDeckLocations(targetDeck.id));
    } catch (err) {
      const details = err.body?.details || [];
      if (details.length > 0) {
        showToast(t('deck.errCheckout', { detail: details[0], extra: details.length > 1 ? t('deck.andMore', { count: details.length - 1 }) : '' }), { error: true });
      } else {
        showToast(failureText(t, err, 'deck.errCheckoutGeneric'), { error: true });
      }
    } finally {
      setCheckingOut(false);
    }
  };

  const handleReturn = async (deck = null) => {
    const targetDeck = deck || activeDeck;
    if (!targetDeck) return;
    try {
      setCheckingOut(true);
      // Capture where each card lives before flipping the flag, so the check-in
      // guide can show where to return them (cards stay in their slots either
      // way, but fetch first to be safe).
      const locations = await fetchDeckLocations(targetDeck.id);
      await sendJson(`/api/decks/${targetDeck.id}/return`, 'PUT');
      showToast(t('deck.returned', { name: targetDeck.name }));
      if (activeDeck && activeDeck.id === targetDeck.id) {
        setActiveDeck(prev => ({ ...prev, checked_out: 0, checked_out_at: null }));
      }
      fetchDecks();
      notifyChanged(true);
      openGuide('checkin', targetDeck.id, locations);
    } catch (err) {
      showToast(failureText(t, err, 'deck.errReturn'), { error: true });
    } finally {
      setCheckingOut(false);
    }
  };

  // Closing the guide via X / back = cancel: revert the toggle we just committed
  // by calling the opposite endpoint. (Done button keeps the status.)
  const handleCheckoutCancel = async () => {
    const id = checkoutDeckId;
    setShowCheckoutModal(false);
    if (!id) return;
    const undo = checkoutMode === 'checkout' ? 'return' : 'checkout';
    try {
      await sendJson(`/api/decks/${id}/${undo}`, 'PUT');
      if (activeDeck && activeDeck.id === id) {
        const back = checkoutMode === 'checkout';
        setActiveDeck(prev => ({ ...prev, checked_out: back ? 0 : 1, checked_out_at: back ? null : new Date().toISOString() }));
      }
      fetchDecks();
      notifyChanged(true);
      showToast(t(checkoutMode === 'checkout' ? 'deck.checkoutCanceled' : 'deck.returnCanceled'));
    } catch (err) {
      showToast(failureText(t, err, 'deck.errUndo'), { error: true });
    }
  };

  // --- DRAW SIMULATOR LOGIC ---
  const startSimulator = () => {
    if (!activeDeck || activeDeck.cards.length === 0) {
      showToast(t('deck.errEmptyDeck'), { error: true });
      return;
    }

    // Expand cards into full array based on quantities
    const fullDeck = [];
    // Tokens kept in the list are never shuffled into the library (#184), and nor
    // is the sideboard: a game starts with the main deck.
    activeDeck.cards.filter(c => !isOutsideDeck(c, activeDeck.game || 'pokemon') && !isSideboard(c)).forEach(c => {
      for (let i = 0; i < c.quantity; i++) {
        fullDeck.push({ ...c });
      }
    });

    const shuffled = shuffleArray(fullDeck);
    setSimulatorDeck(shuffled);
    setHand(shuffled.slice(0, 7));
    if (activeDeck?.game !== 'mtg' && shuffled.length >= 13) {
      setPrizeCards(shuffled.slice(7, 13));
    } else {
      setPrizeCards([]);
    }
    setMulliganCount(0);
    setShowSimulator(true);
  };

  const handleMulligan = () => {
    const shuffled = shuffleArray(simulatorDeck);
    const nextMulligan = mulliganCount + 1;
    const drawCount = Math.max(1, 7 - nextMulligan);
    setSimulatorDeck(shuffled);
    setHand(shuffled.slice(0, drawCount));
    if (activeDeck?.game !== 'mtg' && shuffled.length >= drawCount + 6) {
      setPrizeCards(shuffled.slice(drawCount, drawCount + 6));
    }
    setMulliganCount(nextMulligan);
  };

  const handleDrawCard = () => {
    // Deck is laid out as [hand][prizes][rest]; hand grows by drawing from rest.
    const nextIndex = prizeCards.length + hand.length;
    if (nextIndex >= simulatorDeck.length) {
      showToast(t('deck.errNoCardsLeft'), { error: true });
      return;
    }
    setHand([...hand, simulatorDeck[nextIndex]]);
  };

  // The game the active deck is built for (legacy decks default to Pokémon).
  const deckGame = activeDeck?.game || 'pokemon';
  useAdoptGame(active, viewMode === 'detail' && activeDeck ? deckGame : null, 'deck');
  // The rules its format holds it to — the same table the server enforces. What
  // the deck currently breaks is worked out in Deck Health.
  const deckRules = rulesFor(deckGame, activeDeck?.format);
  // Judged off the deck's own copy of the card when it has one: a search result
  // carries no card text, and the text is what exempts Relentless Rats.
  const limitFor = (card) => copyLimit((activeDeck?.cards || []).find(c => c.name === card.name) || card, deckRules);
  const atCopyLimit = (card) => deckCountByName(activeDeck?.cards, card.name) >= limitFor(card);
  const copyLimitText = (card) => (limitFor(card) === 1
    ? t('deck.errSingleton', { name: displayName(card) })
    : t('deck.errCopyLimit', { count: limitFor(card), name: displayName(card) }));

  if (gone && gone === deckParam) {
    return (
      <GoneThing
        kind="deck" id={gone} all={t('deck.backToDecks')} showToast={showToast}
        onAll={() => openDeck(null)} onBack={async () => { await fetchDecks({ quiet: true }); if (await loadDeckDetails(Number(gone))) setGone(null); }}
      />
    );
  }

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      
      {/* 1. SELECTION MENU VIEW OF ALL DECKS */}
      {viewMode === 'list' && (
        <DeckList
          decks={decks}
          loading={loading}
          loadFailed={loadFailed}
          onRetry={() => fetchDecks()}
          onImportDeck={() => { newDeckForm.setShowImportDecklistArea(true); setShowCreateModal(true); }}
          checkingOut={checkingOut}
          deckSearchTerm={deckSearchTerm}
          setDeckSearchTerm={setDeckSearchTerm}
          deckStatusFilter={deckStatusFilter}
          setDeckStatusFilter={setDeckStatusFilter}
          deckSortBy={deckSortBy}
          setDeckSortBy={setDeckSortBy}
          deckSelectionViewMode={deckSelectionViewMode}
          setDeckSelectionViewMode={setDeckSelectionViewMode}
          setShowCreateModal={setShowCreateModal}
          openDeck={openDeck}
          handleCheckout={handleCheckout}
          handleReturn={handleReturn}
          handleDeleteDeck={handleDeleteDeck}
        />
      )}

      {/* 2. DECK EDITOR / DETAIL VIEW */}
      {viewMode === 'detail' && activeDeck && (
        <DeckEditor
          activeDeck={activeDeck}
          deckGame={deckGame}
          deckRules={deckRules}
          showToast={showToast}
          deckDraft={deckDraft}
          setDeckDraft={setDeckDraft}
          handleSaveDeckProperties={handleSaveDeckProperties}
          openDeck={openDeck}
          setShowExportModal={setShowExportModal}
          setShowImportModal={setShowImportModal}
          loadDeckDetails={loadDeckDetails}
          onCollectionChanged={() => notifyChanged(false)}
          checkingOut={checkingOut}
          handleCheckout={handleCheckout}
          handleReturn={handleReturn}
          startSimulator={startSimulator}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          searching={searching}
          searchResults={searchResults}
          handleSearchCards={handleSearchCards}
          savingCard={savingCard}
          atCopyLimit={atCopyLimit}
          copyLimitText={copyLimitText}
          addBoard={addBoard}
          setAddBoard={setAddBoard}
          handleAddCardToDeck={handleAddCardToDeck}
          handleUpdateCardQty={handleUpdateCardQty}
          handleMoveCard={handleMoveCard}
          handleToggleCommander={handleToggleCommander}
          cardDisplayMode={cardDisplayMode}
          setCardDisplayMode={setCardDisplayMode}
          deckCardSortBy={deckCardSortBy}
          setDeckCardSortBy={setDeckCardSortBy}
          deckCardLocations={deckCardLocations}
          setPreviewCard={setPreviewCard}
        />
      )}

      {/* --- POPUPS & MODALS --- */}

      {/* A. Create Deck Modal */}
      {newDeckForm.showCreateModal && (
        <DeckCreateDialog form={newDeckForm} showToast={showToast} fetchDecks={fetchDecks} />
      )}

      {/* B. Draw Hand Simulator Modal */}
      {showSimulator && (
        <DeckSimulatorDialog
          hand={hand}
          prizeCards={prizeCards}
          mulliganCount={mulliganCount}
          simulatorDeck={simulatorDeck}
          setShowSimulator={setShowSimulator}
          startSimulator={startSimulator}
          handleMulligan={handleMulligan}
          handleDrawCard={handleDrawCard}
          setPreviewCard={setPreviewCard}
        />
      )}

      {/* C. Export Modal */}
      {showExportModal && (
        <DeckExportDialog
          activeDeck={activeDeck}
          deckRules={deckRules}
          exportFormat={exportFormat}
          setExportFormat={setExportFormat}
          setShowExportModal={setShowExportModal}
          showToast={showToast}
        />
      )}

      {/* D. Import Modal with Collection Comparison */}
      {showImportModal && (
        <DeckImportDialog
          activeDeck={activeDeck}
          deckRules={deckRules}
          importText={importText}
          setImportText={setImportText}
          importComparison={importComparison}
          setImportComparison={setImportComparison}
          comparingImport={comparingImport}
          setComparingImport={setComparingImport}
          setShowImportModal={setShowImportModal}
          showToast={showToast}
          loadDeckDetails={loadDeckDetails}
        />
      )}

      {/* E. High-Res Card Art Preview Popover */}
      {previewCard && (
        <Modal onClose={() => setPreviewCard(null)} label={displayName(previewCard)}
          className="glass-panel" style={{ maxWidth: '340px', padding: '1rem', position: 'relative', textAlign: 'center', animation: 'draw-card-anim 0.25s ease-out forwards' }}>
            <button className="btn btn-secondary btn-icon-only" onClick={() => setPreviewCard(null)} aria-label={t('common.close')} style={{ position: 'absolute', top: '0.5rem', right: '0.5rem', borderRadius: '50%', zIndex: 10 }}>
              <X size={16} />
            </button>
            <CardImage
              card={previewCard}
              style={{ width: '100%', borderRadius: '10px', boxShadow: '0 8px 24px rgba(0,0,0,0.6)' }}
            />
            <h4 style={{ color: 'var(--text-strong)', margin: '0.75rem 0 0.25rem 0', fontSize: '1rem' }}>{displayName(previewCard)}</h4>
            <p style={{ color: 'var(--text-secondary)', margin: 0, fontSize: '0.75rem' }}>
              {previewCard.set_name} • #{previewCard.number} ({previewCard.rarity || 'Common'})
            </p>
        </Modal>
      )}

      {/* Checkout Locator Modal */}
      {showCheckoutModal && (
        <CheckoutWizardModal
          locationsData={checkoutLocations}
          mode={checkoutMode}
          onCancel={handleCheckoutCancel}
          onClose={() => setShowCheckoutModal(false)}
        />
      )}

    </div>
  );
}

export default memo(DeckBuilder);
