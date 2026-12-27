import { useState, useEffect, useRef, memo } from 'react';
import { X } from 'lucide-react';
import { useShownTrigger } from '../utils/useShownTrigger';
import { displayName } from '../utils/languages';
import { useTabParam, setTabParam, goToTab } from '../utils/router';
import { useAdoptGame } from '../utils/useAdoptGame';
import Modal from './Modal';
import CardImage from './CardImage';
import GoneThing from './GoneThing';
import { useT } from '../utils/i18n';
import { rulesFor, copyLimit } from '../utils/deckRules';
import { openingOf } from '../utils/openingHand';
import { deckCardUndo, trashUndo, undoToast } from '../utils/undo';
import { failureText } from '../utils/apiError';
import { fetchJson, sendJson } from '../utils/request';
import { deckCountByName } from './deck/deckHelpers';
import { useWantMissing } from './deck/deckActions';
import { useNewDeckForm } from './deck/useNewDeckForm';
import DeckOverview from './deck/DeckOverview';
import DeckPage from './deck/DeckPage';
import DeckOut from './deck/DeckOut';
import DeckNewDialog from './deck/DeckNewDialog';
import DeckSettingsDialog from './deck/DeckSettingsDialog';
import { CoverDialog, LabelDialog, CollectDialog } from './deck/DeckMenuDialogs';
import DeckHandDialog from './deck/DeckHandDialog';
import DeckCopyDialog from './deck/DeckCopyDialog';
import DeckImportDialog from './deck/DeckImportDialog';

// The properties PUT /decks/:id replaces as a whole; a change sends the rest as they are.
const properties = (deck) => ({ name: deck.name, description: deck.description || '' });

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
  // The open deck is in the URL (/decks/:id), so Back/Forward, a reload and a
  // link all open it; the list's clicks and the close button only change the URL.
  const deckParam = useTabParam('deckbuilder');
  const openDeck = (id) => setTabParam('deckbuilder', id);
  const addressed = useRef(deckParam);
  addressed.current = deckParam;
  const [gone, setGone] = useState(null); // the address names a deck that is not there

  const [find, setFind] = useState({ term: '', status: 'all', sort: 'created_desc' });
  const [view, setView] = useState({ by: 'kind', view: 'list' });
  // The open board: 'main', or 'side' for the sideboard. "Put in" adds to it.
  const [board, setBoard] = useState('main');
  const [dialog, setDialog] = useState(null); // 'settings' | 'cover' | 'label' | 'collect' | 'import' | 'copy' | 'hand'
  const [previewCard, setPreviewCard] = useState(null);
  const newDeckForm = useNewDeckForm();
  const [copyFormat, setCopyFormat] = useState(null); // null: the game's own

  // Import into the open deck: kept here, so closing the dialog keeps what was pasted.
  const [importText, setImportText] = useState('');
  const [importComparison, setImportComparison] = useState(null);
  const [comparingImport, setComparingImport] = useState(false);

  // Taking a deck out, putting it back, or looking where it is: { mode, deck,
  // cards, locations }. Nothing changes until it is confirmed.
  const [guide, setGuide] = useState(null);
  const [moving, setMoving] = useState(false);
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
    if (activeDeck) loadDeckDetails(activeDeck.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch on the trigger only
  }, [shownTrigger]);

  // A change made here that the other tabs show (a checkout or return, adding a
  // deck's cards to the collection): App bumps statsTrigger for them. The bump
  // comes back here too; this tab has reloaded what it needs.
  const notifyChanged = () => {
    if (!onUpdate) return;
    ownBump.current = true;
    onUpdate();
  };

  // A deck that is not there (deleted, someone else's) says so and offers it back
  // from the trash; one that will not load closes again.
  useEffect(() => {
    if (!decksLoaded) return;
    setDialog(null);
    setGuide(g => (g && String(g.deck.id) === deckParam ? g : null));
    if (deckParam == null) {
      if (activeDeck) {
        setActiveDeck(null);
        fetchDecks({ quiet: true });
      }
      return;
    }
    if (activeDeck && String(activeDeck.id) === deckParam) return;
    // Another deck opens on its main deck.
    setBoard('main');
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

  // Where each of a deck's cards is kept, or null when that cannot be read: the
  // deck still opens without it.
  const fetchDeckLocations = (deckId) => fetchJson(`/api/decks/${deckId}/locations`)
    .then(({ data }) => data, (err) => { console.error(err); return null; });

  const loadDeckDetails = async (deckId) => {
    try {
      const [{ data }, locations] = await Promise.all([fetchJson(`/api/decks/${deckId}`), fetchDeckLocations(deckId)]);
      // Another deck was opened meanwhile: a late answer must not take its place.
      if (String(deckId) !== addressed.current) return true;
      setDeckCardLocations(Object.fromEntries((locations || []).map(({ card_id, locations: cardLocations }) => [card_id, cardLocations])));
      setActiveDeck(data);
      return true;
    } catch (err) {
      if (err.status === 404) return null;
      if (String(deckId) !== addressed.current) return true;
      showToast(failureText(t, err, 'deck.errLoadDetails'), { error: true });
      return false;
    }
  };

  const saveDeck = async (changes) => {
    if (!activeDeck) return;
    try {
      await sendJson(`/api/decks/${activeDeck.id}`, 'PUT', { ...properties(activeDeck), ...changes });
      setDialog(null);
      showToast(t('common.saved'));
      // The answer to what counts as owned can change with any of it.
      await loadDeckDetails(activeDeck.id);
      fetchDecks({ quiet: true });
    } catch (err) {
      showToast(failureText(t, err, 'deck.errSave'), { error: true });
    }
  };

  // The deck's row for a card in one board, and all its copies in both.
  const deckRow = (cardId, at) => activeDeck?.cards.find(c => c.id === cardId && (c.board === 'side' ? 'side' : 'main') === at);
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

  // `unowned`: found among every card, so it may go in without being owned.
  const putCard = async (card, at, unowned) => {
    if (!activeDeck || savingCard) return;
    const existing = deckRow(card.id, at);
    await saveCard('', 'POST', {
      card_id: card.id, quantity: existing ? existing.quantity + 1 : 1, board: at, ...(unowned ? { allow_missing: true } : {}),
    }, {
      done: t(at === 'side' ? 'deck.addedCardSide' : 'sets.addedOne', { name: displayName(card) }),
      failed: 'inspector.errAddDeck',
    });
  };

  // A card's count in one board. A deck may list more than is owned: the row then
  // says how many are needed. The format's copy limit still holds.
  const setQty = async (cardId, quantity, at) => {
    if (!activeDeck || savingCard || !Number.isFinite(quantity)) return;
    if (quantity <= 0) { removeCard(cardId, at); return; }
    const card = deckRow(cardId, at);
    const more = card && quantity > card.quantity;
    if (more && atCopyLimit(card)) { showToast(copyLimitText(card)); return; }
    await saveCard('', 'POST', { card_id: cardId, quantity, board: at, ...(more ? { allow_missing: true } : {}) }, { failed: 'deck.errQuantity' });
  };

  // Legality is reported, not enforced: a command zone is built one card at a time.
  const toggleCommander = async (card) => {
    if (!activeDeck || savingCard) return;
    await saveCard(`/${encodeURIComponent(card.id)}/commander`, 'PUT', { commander: !card.is_commander }, { failed: 'deck.errCommander' });
  };

  // One copy between the main deck and the sideboard.
  const moveCard = async (card) => {
    if (!activeDeck || savingCard) return;
    const from = card.board === 'side' ? 'side' : 'main';
    const to = from === 'side' ? 'main' : 'side';
    await saveCard(`/${encodeURIComponent(card.id)}/move`, 'POST', { from, to, quantity: 1 }, {
      done: t(to === 'side' ? 'deck.movedToSideboard' : 'deck.movedToMain', { name: displayName(card) }),
      failed: 'loc.errMove',
    });
  };

  const removeCard = async (cardId, at) => {
    if (!activeDeck) return;
    const deckId = activeDeck.id;
    const undo = deckCardUndo(deckId, deckRow(cardId, at));
    try {
      await sendJson(`/api/decks/${deckId}/cards/${encodeURIComponent(cardId)}${at === 'side' ? '?board=side' : ''}`, 'DELETE');
      showToast(t('deck.cardRemoved'), undoToast(undo, { showToast, t, onDone: () => loadDeckDetails(deckId) }));
      loadDeckDetails(deckId);
    } catch (err) {
      showToast(failureText(t, err, 'addFlow.errRemove'), { error: true });
    }
  };

  const deleteDeck = async () => {
    const { id, name } = activeDeck;
    try {
      const { data } = await sendJson(`/api/decks/${id}`, 'DELETE');
      showToast(t('toast.deleted', { name }), undoToast(trashUndo(data), { showToast, t, onDone: () => fetchDecks({ quiet: true }) }));
      openDeck(null);
    } catch (err) {
      showToast(failureText(t, err, 'deck.errDelete'), { error: true });
    }
  };

  const duplicateDeck = async () => {
    const { id, name } = activeDeck;
    try {
      const { data } = await sendJson('/api/decks', 'POST', { copy_of: id, name: t('deck.copyName', { name }) });
      showToast(t('deck.madeCopy', { name }));
      await fetchDecks({ quiet: true });
      openDeck(data.id);
    } catch (err) {
      showToast(failureText(t, err, 'deck.errCreate'), { error: true });
    }
  };

  // The list of where a deck's cards are, to fetch them or put them back.
  const openGuide = async (mode, deck) => {
    const [locations, cards] = await Promise.all([
      fetchDeckLocations(deck.id),
      deck.cards || fetchJson(`/api/decks/${deck.id}`).then(({ data }) => data.cards, () => []),
    ]);
    if (!locations) { showToast(t('deck.errLoadDetails'), { error: true }); return; }
    setGuide({ mode, deck, cards, locations });
    window.scrollTo(0, 0);
  };
  const takeOrReturn = (deck) => openGuide(deck.checked_out ? 'back' : 'out', deck);

  // "I have it all" / "It's all back". `partial`: take out what there is.
  const confirmGuide = async (partial) => {
    const { mode, deck } = guide;
    const out = mode === 'out';
    setMoving(true);
    try {
      await sendJson(`/api/decks/${deck.id}/${out ? 'checkout' : 'return'}`, 'PUT', out ? { partial } : undefined);
      showToast(t(out ? 'deck.checkedOut' : 'deck.returned', { name: deck.name }));
      setGuide(null);
      if (activeDeck?.id === deck.id) await loadDeckDetails(deck.id);
      fetchDecks({ quiet: true });
      notifyChanged();
    } catch (err) {
      const details = err.body?.details || [];
      if (details.length > 0) {
        showToast(t('deck.errCheckout', { detail: details[0], extra: details.length > 1 ? t('deck.andMore', { count: details.length - 1 }) : '' }), { error: true });
      } else {
        showToast(failureText(t, err, out ? 'deck.errCheckoutGeneric' : 'deck.errReturn'), { error: true });
      }
    } finally {
      setMoving(false);
    }
  };

  const wantMissing = useWantMissing(showToast);

  // The game the active deck is built for (legacy decks default to Pokémon).
  const deckGame = activeDeck?.game || 'pokemon';
  const shown = activeDeck && String(activeDeck.id) === deckParam ? activeDeck : null;
  useAdoptGame(active, shown ? deckGame : null);
  // The rules its format holds it to, the same table the server enforces.
  const deckRules = rulesFor(deckGame, activeDeck?.format);
  // Judged off the deck's own copy of the card when it has one: a search result
  // carries no card text, and the text is what exempts Relentless Rats.
  const limitFor = (card) => copyLimit((activeDeck?.cards || []).find(c => c.name === card.name) || card, deckRules);
  const atCopyLimit = (card) => deckCountByName(activeDeck?.cards, card.name) >= limitFor(card);
  const copyLimitText = (card) => (limitFor(card) === 1
    ? t('deck.errSingleton', { name: displayName(card) })
    : t('deck.errCopyLimit', { count: limitFor(card), name: displayName(card) }));
  // A leader or a hero alone leaves nothing to draw from.
  const drawHand = () => {
    if (openingOf({ game: deckGame, format: shown.format, cards: shown.cards }).deck.length) setDialog('hand');
    else showToast(t('deck.errEmptyDeck'), { error: true });
  };

  if (gone && gone === deckParam) {
    return (
      <GoneThing
        kind="deck" id={gone} all={t('deck.backToDecks')} showToast={showToast}
        onAll={() => openDeck(null)} onBack={async () => { await fetchDecks({ quiet: true }); if (await loadDeckDetails(Number(gone))) setGone(null); }}
      />
    );
  }

  const close = () => setDialog(null);
  const meta = shown && decks.find(d => d.id === shown.id);

  return (
    <div style={{ maxWidth: '1280px', margin: '0 auto' }}>
      {guide ? (
        <DeckOut key={`${guide.mode} ${guide.deck.id}`} {...guide} busy={moving} onDone={confirmGuide} onCancel={() => setGuide(null)} />
      ) : deckParam == null ? (
        <DeckOverview
          decks={decks} loading={loading} loadFailed={loadFailed} onRetry={() => fetchDecks()} busy={moving} find={find} setFind={setFind}
          onNew={() => newDeckForm.open(false)} onPaste={() => newDeckForm.open(true)} onReadyMade={() => goToTab('precons')}
          onOpen={openDeck} onReturn={takeOrReturn} onWant={wantMissing}
        />
      ) : shown ? (
        <DeckPage
          deck={shown} place={meta?.place} game={deckGame} rules={deckRules} onBack={() => openDeck(null)} board={board} onBoard={setBoard}
          view={{ ...view, onBy: (by) => setView(v => ({ ...v, by })), onView: (next) => setView(v => ({ ...v, view: next })) }}
          locations={deckCardLocations} saving={savingCard} busy={moving} blocked={(card) => (atCopyLimit(card) ? copyLimitText(card) : null)}
          inDeck={copiesInDeck} onPut={putCard} onQty={setQty} onMove={moveCard} onCommander={toggleCommander}
          onPreview={setPreviewCard} onWant={wantMissing} onHand={drawHand}
          onCopy={() => setDialog('copy')} onTake={() => takeOrReturn(shown)}
          onDialog={(name) => (name === 'where' ? openGuide('where', shown) : setDialog(name))}
          onDuplicate={duplicateDeck} onDelete={deleteDeck} onAnyPrinting={() => saveDeck({ any_printing: !shown.any_printing })} showToast={showToast}
        />
      ) : <div className="spinner" style={{ margin: '3rem auto' }} />}

      {newDeckForm.shown && (
        <DeckNewDialog
          form={newDeckForm} showToast={showToast} onClose={newDeckForm.close} onWant={wantMissing}
          onMade={async (id) => { await fetchDecks({ quiet: true }); openDeck(id); }}
          onReadyMade={() => { newDeckForm.close(); goToTab('precons'); }}
        />
      )}
      {shown && dialog === 'settings' && <DeckSettingsDialog deck={shown} game={deckGame} onSave={saveDeck} onClose={close} />}
      {shown && dialog === 'cover' && <CoverDialog deck={shown} onPick={(cover_card_id) => saveDeck({ cover_card_id })} onClose={close} />}
      {shown && dialog === 'label' && <LabelDialog deck={shown} onSave={(category) => saveDeck({ category })} onClose={close} />}
      {shown && dialog === 'collect' && (
        <CollectDialog deck={shown} showToast={showToast} onClose={close}
          onDone={() => { close(); loadDeckDetails(shown.id); fetchDecks({ quiet: true }); notifyChanged(); }} />
      )}
      {shown && dialog === 'copy' && <DeckCopyDialog deck={shown} rules={deckRules} format={copyFormat} setFormat={setCopyFormat} onClose={close} showToast={showToast} />}
      {shown && dialog === 'hand' && <DeckHandDialog deck={shown} game={deckGame} onClose={close} onPreview={setPreviewCard} />}
      {shown && dialog === 'import' && (
        <DeckImportDialog
          activeDeck={shown} deckRules={deckRules} importText={importText} setImportText={setImportText}
          importComparison={importComparison} setImportComparison={setImportComparison}
          comparingImport={comparingImport} setComparingImport={setComparingImport}
          setShowImportModal={close} showToast={showToast} loadDeckDetails={loadDeckDetails}
        />
      )}

      {previewCard && (
        <Modal onClose={() => setPreviewCard(null)} label={displayName(previewCard)} className="glass-panel deck-art">
          <button type="button" className="btn btn-secondary btn-icon-only" onClick={() => setPreviewCard(null)} aria-label={t('common.close')}><X size={16} /></button>
          <CardImage card={previewCard} />
          <h4>{displayName(previewCard)}</h4>
          <p>{[previewCard.set_name, previewCard.number && `#${previewCard.number}`, previewCard.rarity].filter(Boolean).join(' · ')}</p>
        </Modal>
      )}
    </div>
  );
}

export default memo(DeckBuilder);
