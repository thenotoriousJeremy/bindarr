import { useState, useEffect, useMemo, useRef } from 'react';
import { Search, Plus, X, ShieldAlert, Check, MousePointerClick, Zap, Undo2, Maximize2 } from 'lucide-react';
import Price from './Price';
import { resolveCardPrice } from '../utils/resolveCardPrice';
import CardEntryFields from './CardEntryFields';
import FinishQuantities from './FinishQuantities';
import CardImageZoom from './CardImageZoom';
import ScryfallSyntaxHelp from './ScryfallSyntaxHelp';
import { checkSearchSyntax, syntaxErrorText } from '../utils/scryfallSyntax';
import { translateJapaneseName, POKEMON_EN_TO_JP, getCardDisplayName, loadNameDictionaries, hasJapaneseText } from '../utils/langHelper';
import { useMultiSelect } from '../utils/useMultiSelect';
import { CONDITIONS, getPrintings, conditionLabel, printingLabel } from '../utils/cardOptions';
import { MAX_COPIES, guessPrinting, initialFinishCounts, finishAdds, copiesIn, leadFinish, mergeAddResults, finishSummary } from '../utils/addFlow';
import { parseRapidEntry, rapidSuffixHints, SUFFIX_NAMES } from '../utils/rapidEntry';
import { addedUndo, undoToast } from '../utils/undo';
import { loadStoredUser } from '../utils/storedUser';
import { langName, isEnglish, displayName, translatedName, setReference, setCode, getLanguagesForGame, isLanguageSupported } from '../utils/languages';
import { defaultGame, gameOptions, showGamePicker, gameLabel, hasFeature } from '../utils/games';
import CustomCardForm from './CustomCardForm';
import CustomCardActions from './CustomCardActions';
import CardImage from './CardImage';
import AddToListSelect from './AddToListSelect';
import WishlistHeart, { AddSelectedToWishlist } from './WishlistHeart';
import { useT } from '../utils/i18n';
import { onActivateKey, useEscape } from '../utils/a11y';
import RiotNotice from './RiotNotice';
import { apiErrorText } from '../utils/apiError';
import { LatestRequest, isAbortError, sendJson } from '../utils/request';
import SelectionBar, { BarDivider } from './SelectionBar';
import PreconMatches from './PreconMatches';

// Search failures worth explaining in-page rather than only as a toast. `keyHint`
// marks the ones a user API key actually fixes; an upstream 5xx does not. Title
// and body are looked up as searchErr.<code>.title / .body.
const SEARCH_ERRORS = {
  'invalid-key': { keyHint: true },
  'rate-limit': { keyHint: true },
  upstream: { keyHint: false },
};

// A game's card list still being written on this device (X-Catalogue-Pending: a
// TCGplayer-catalogue game's first use in device mode) is asked for again this
// often, so its sets turn up once it is done.
const CATALOGUE_RETRY_MS = 10000;
const cataloguePending = (res) => res.headers?.get('X-Catalogue-Pending') === '1';

function CardSearch({ onAddSuccess, onDataChanged, showToast, setActiveTab }) {
  const { t } = useT();
  const [query, setQuery] = useState('');
  const [numberQuery, setNumberQuery] = useState('');
  const [setCodeQuery, setSetCodeQuery] = useState('');
  // Honour the default game from Settings, like the scanner and collection do —
  // and never open on a game the user has hidden.
  const [game, setGame] = useState(() => defaultGame());
  // Which language's printings to search. Magic comes from Scryfall in every
  // language; non-English Pokémon comes from TCGdex (pokemontcg.io is English-only).
  const [searchLang, setSearchLang] = useState('en');
  const [cards, setCards] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(null);
  // The last search was answered while the game's card list was still being
  // written: an empty answer then means "not yet", not "no such card".
  const [searchPending, setSearchPending] = useState(false);
  // A Magic query that cannot be read (an open quote, a stray parenthesis), shown
  // under the box instead of being sent off to come back empty.
  const [syntaxError, setSyntaxError] = useState(null);
  // What the precon strip searches for: the last submitted name and set.
  const [preconSearch, setPreconSearch] = useState(null);

  // Paging. A full page back means there is probably another one; `total` is the
  // provider's real match count when it reports one (cache hits don't).
  const [pageSize, setPageSize] = useState(() => parseInt(localStorage.getItem('search_page_size'), 10) || 60);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [total, setTotal] = useState(null);

  // Multi-select for bulk add — the same hook, gesture and visuals the
  // collection uses, so selecting works identically on both screens. Only the
  // action differs: bulk ADD here, bulk edit there (so runBulk goes unused).
  const {
    selectMode, setSelectMode, selectedIds, setSelectedIds, selectAt,
    clearSelection, exitSelectMode, pressHandlers, longPressFired,
  } = useMultiSelect({ showToast });
  const [bulkAdding, setBulkAdding] = useState(false);

  // Set-code autocomplete, sourced from the sets already cached in the DB.
  const [knownSets, setKnownSets] = useState([]);

  // Rapid add: set code stays pinned, type a collector number, press Enter, the
  // card goes straight in. `rapidLog` is the running receipt with undo.
  const [rapidMode, setRapidMode] = useState(false);
  const [rapidNumber, setRapidNumber] = useState('');
  const [rapidBusy, setRapidBusy] = useState(false);
  const [rapidLog, setRapidLog] = useState([]);
  const rapidInputRef = useRef(null);

  // Custom cards: the create form, seeded with what was being looked for; the
  // set of the last one made, so the next starts there; and a count that
  // re-reads the set suggestions.
  const [customForm, setCustomForm] = useState(null);
  const lastCustomSet = useRef('');
  const [customRound, setCustomRound] = useState(0);

  // Filter states
  const [filterRarity, setFilterRarity] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterSupertype, setFilterSupertype] = useState('');
  const [sortBy, setSortBy] = useState('relevance');

  // Drawer states
  const [selectedCard, setSelectedCard] = useState(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);

  // Form states. `quantity` and `printing` are the rapid and bulk bars' copies and
  // finish; the drawer counts copies per finish instead (`finishCounts`,
  // FinishQuantities), so one add can be two normal and a reverse holo.
  const [quantity, setQuantity] = useState(1);
  const [condition, setCondition] = useState('Near Mint');
  const [printing, setPrinting] = useState('Normal');
  const [finishCounts, setFinishCounts] = useState({});
  // The drawer's add is running (a ref for the guard, state for the button).
  const drawerBusy = useRef(false);
  const [drawerAdding, setDrawerAdding] = useState(false);
  const [language, setLanguage] = useState('English');
  // Blank means "not said": the server then records what the copy is worth that
  // day as its price paid (the owner's default), where a 0 would say it was free.
  const [purchasePrice, setPurchasePrice] = useState('');
  const [grader, setGrader] = useState('Raw');
  const [grade, setGrade] = useState('');
  const [certNumber, setCertNumber] = useState('');
  // What the blank price field will be filled with, as its placeholder.
  const paidPlaceholder = loadStoredUser()?.default_price_paid === false ? '0.00' : t('addFlow.paidDefault');
  // The finishes this game's cards come in: the only ones the bars offer.
  const gameFinishes = getPrintings(game);

  // Set codes for the autocomplete. The sets table already holds every set for
  // both games, so nobody has to know that "ltr" means Tales of Middle-earth.
  // MTG ids are stored prefixed ("mtg-ltr"); the search wants the bare code.
  // `lang` matters here: Japan gets Pokémon sets the West never sees, so the set
  // list is per-language (the route reads it from TCGdex for those).
  useEffect(() => {
    let cancelled = false;
    let retry = null;
    setKnownSets([]);
    const load = () => fetch(`/api/sets?game=${game}&lang=${encodeURIComponent(searchLang)}`)
      .then((r) => {
        if (cataloguePending(r) && !cancelled) retry = setTimeout(load, CATALOGUE_RETRY_MS);
        return r.ok ? r.json() : [];
      })
      .then(rows => {
        if (cancelled) return;
        const seen = new Set();
        setKnownSets(rows
          .filter(s => !s.game || s.game === game)
          // A custom set is known by its name; its id means nothing to anyone.
          .map(s => ({ code: game === 'custom' ? s.name : String(s.id || '').replace(/^mtg-/, ''), name: s.name }))
          .filter(s => s.code && !seen.has(s.code) && seen.add(s.code))
          .reverse()); // newest first — that is what people are adding
      })
      .catch(() => {});
    load();
    return () => { cancelled = true; clearTimeout(retry); };
  }, [game, searchLang, customRound]);

  // Only the newest search may write results. Without this a slow "pika"
  // answered after a quick "pikachu" and replaced its results; now starting a
  // search aborts the one before it, and a response that lands late anyway is
  // dropped. Leaving the screen aborts whatever is still running.
  const searchReq = useRef(null);
  if (!searchReq.current) searchReq.current = new LatestRequest();
  // The same rule for the quick-add drawer's language switch: picking German
  // then Japanese quickly must end on the Japanese printing.
  const printingReq = useRef(null);
  if (!printingReq.current) printingReq.current = new LatestRequest();
  useEffect(() => () => { searchReq.current.cancel(); printingReq.current.cancel(); }, []);

  // pageNum > 1 appends to the existing results instead of replacing them.
  const runSearch = async (pageNum, size = pageSize) => {
    const req = searchReq.current.begin();
    const append = pageNum > 1;
    if (append) setLoadingMore(true); else setLoading(true);
    setSearchError(null);
    if (!append) {
      setSearching(true);
      setSearchPending(false);
      setFilterType('');
      setFilterRarity('');
      setFilterSupertype('');
      setSortBy('relevance');
      clearSelection();
      setTotal(null);
    }
    try {
      const params = new URLSearchParams();
      // Support typing Japanese names in English search or English names in Japanese search
      let finalQuery = query || '';
      if (query && game === 'pokemon') {
        const isJa = searchLang === 'ja' || searchLang === 'Japanese';
        // The name maps are fetched on first use; a search that needs them waits.
        if (isJa || hasJapaneseText(query)) await loadNameDictionaries().catch(() => {});
        if (isJa) {
          const jpMapped = POKEMON_EN_TO_JP[query.trim()];
          if (jpMapped) finalQuery = jpMapped;
        } else if (isEnglish(searchLang)) {
          const enMapped = translateJapaneseName(query);
          if (enMapped) finalQuery = enMapped;
        }
      }
      if (finalQuery) params.append('name', finalQuery);
      if (numberQuery) params.append('number', numberQuery);
      if (setCodeQuery) params.append('set', setCodeQuery);
      params.append('scope', 'internet');
      params.append('game', game);
      params.append('lang', searchLang);
      params.append('page', pageNum);
      params.append('limit', size);

      const response = await fetch(`/api/search?${params.toString()}`, { signal: req.signal });
      if (!req.isLatest()) return;
      if (response.ok) {
        const data = await response.json();
        if (!req.isLatest()) return;
        const reported = parseInt(response.headers.get('X-Total-Count'), 10);
        if (Number.isFinite(reported)) setTotal(reported);
        if (!append) setSearchPending(cataloguePending(response));
        setHasMore(data.length >= size);
        setPage(pageNum);
        // Paging shifts the exact-match head off later pages, so the same
        // printing can come back twice — keep the first copy.
        setCards(prev => {
          if (!append) return data;
          const seen = new Set(prev.map(c => c.id));
          return [...prev, ...data.filter(c => !seen.has(c.id))];
        });
        // Exactly one match means the search already identified the card (set +
        // number usually does). Skip the "click the only result" step.
        if (!append && data.length === 1 && !selectMode) openQuickAdd(data[0]);
      } else {
        const errData = await response.json().catch(() => ({}));
        if (!req.isLatest()) return;
        // The server read the query and refused it (or Scryfall did): that belongs
        // under the box, like the check in handleSearch.
        if (response.status === 400 && errData.code) { setSyntaxError(errData); return; }
        if (response.status === 403 || errData.error === 'Invalid API Key') {
          setSearchError('invalid-key');
        } else if (response.status === 429 || errData.error === 'Rate limit exceeded') {
          setSearchError('rate-limit');
        } else if (response.status === 503) {
          setSearchError('upstream');
        }
        showToast(apiErrorText(t, errData, 'search.errRequest'));
      }
    } catch (err) {
      if (isAbortError(err) || !req.isLatest()) return;
      console.error(err);
      showToast(t('search.errApi'));
    } finally {
      if (req.isLatest()) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };

  const handleSearch = (e) => {
    if (e) e.preventDefault();
    if (!query && !numberQuery && !setCodeQuery) return;
    // Magic's name box also takes Scryfall syntax. Syntax that cannot be read is
    // named here, before a request; anything that reads goes to Scryfall intact.
    const problem = game === 'mtg' ? checkSearchSyntax(query) : null;
    setSyntaxError(problem);
    if (problem) return;
    // A new object each search, so the precon strip looks again even for the same words.
    setPreconSearch({ q: query.trim(), set: setCodeQuery.trim() });
    runSearch(1);
  };

  const changePageSize = (size) => {
    setPageSize(size);
    localStorage.setItem('search_page_size', String(size));
    if (searching) runSearch(1, size);
  };

  // Dynamically compute filters from search results
  const uniqueRarities = useMemo(() => {
    const set = new Set();
    cards.forEach(c => { if (c.rarity) set.add(c.rarity); });
    return Array.from(set).sort();
  }, [cards]);

  const uniqueSupertypes = useMemo(() => {
    const set = new Set();
    cards.forEach(c => { if (c.supertype) set.add(c.supertype); });
    return Array.from(set).sort();
  }, [cards]);

  const uniqueTypes = useMemo(() => {
    const set = new Set();
    cards.forEach(c => {
      if (c.types) {
        c.types.forEach(t => set.add(t));
      }
    });
    return Array.from(set).sort();
  }, [cards]);

  // Apply filters and sorting
  const filteredAndSortedCards = useMemo(() => {
    let result = [...cards];

    // Apply filters
    if (filterRarity) {
      result = result.filter(c => c.rarity === filterRarity);
    }
    if (filterSupertype) {
      result = result.filter(c => c.supertype === filterSupertype);
    }
    if (filterType) {
      result = result.filter(c => c.types && c.types.includes(filterType));
    }

    // Apply sorting
    if (sortBy === 'name-asc') {
      result.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortBy === 'name-desc') {
      result.sort((a, b) => b.name.localeCompare(a.name));
    } else if (sortBy === 'price-asc') {
      result.sort((a, b) => (a.price_trend || 0) - (b.price_trend || 0));
    } else if (sortBy === 'price-desc') {
      result.sort((a, b) => (b.price_trend || 0) - (a.price_trend || 0));
    } else if (sortBy === 'number-asc') {
      result.sort((a, b) => {
        const numA = parseInt(a.number, 10);
        const numB = parseInt(b.number, 10);
        if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
        return a.number.localeCompare(b.number);
      });
    } else if (sortBy === 'number-desc') {
      result.sort((a, b) => {
        const numA = parseInt(a.number, 10);
        const numB = parseInt(b.number, 10);
        if (!isNaN(numA) && !isNaN(numB)) return numB - numA;
        return b.number.localeCompare(a.number);
      });
    }

    return result;
  }, [cards, filterRarity, filterSupertype, filterType, sortBy]);

  // Tap: swallowed if a long-press just armed selection; otherwise toggle (in
  // select mode) or open Quick Add. Mirrors CollectionList.activateCard.
  const handleCardClick = (card, event) => {
    if (longPressFired.current) { longPressFired.current = false; return; }
    if (selectMode) selectAt(card.id, filteredAndSortedCards.map(c => c.id), event?.shiftKey);
    else openQuickAdd(card);
  };

  const handleBulkAdd = async () => {
    const ids = filteredAndSortedCards.filter(c => selectedIds.has(c.id)).map(c => c.id);
    if (ids.length === 0) { showToast(t('search.errNoneSelected')); return; }
    setBulkAdding(true);
    try {
      // No purchase_price: the bar has no price field, so each copy gets the
      // owner's default (what it is worth today) rather than a price of 0.
      const response = await fetch('/api/collection/bulk-add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          card_ids: ids,
          quantity: parseInt(quantity, 10) || 1,
          condition,
          printing,
          language,
          game
        })
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        showToast(data.message || t('search.addedCards', { count: ids.length }));
        // Reflect the new owned counts without re-running the search.
        const added = parseInt(quantity, 10) || 1;
        setCards(prev => prev.map(c => (selectedIds.has(c.id)
          ? { ...c, owned_qty: (c.owned_qty || 0) + added }
          : c)));
        exitSelectMode();
        onAddSuccess();
      } else {
        showToast(apiErrorText(t, data, 'search.errBulkAdd'));
      }
    } catch (err) {
      console.error(err);
      showToast(t('search.errAddCards'));
    } finally {
      setBulkAdding(false);
    }
  };

  // One card straight into the collection, no drawer. Unstacked, like every
  // other add path, so a quantity of 5 becomes 5 individually placeable rows
  // instead of one row stuck showing "x5"; undo removes every id it returns.
  // No purchase_price, as in the bulk add: the rapid bar has no price field.
  const addCardNow = async (card, { printing: finish, quantity: copies }) => {
    const response = await fetch('/api/collection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        card_id: card.id,
        quantity: copies,
        condition,
        printing: finish,
        language,
        game,
        location_id: null
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(apiErrorText(t, data, 'search.errAddCard'));
    return data;
  };

  // The cards of the pinned set with this collector number, or an Error carrying
  // the message to show.
  const lookupInSet = async (number) => {
    const params = new URLSearchParams({
      number, set: setCodeQuery, scope: 'internet', game, lang: searchLang, page: '1', limit: '10'
    });
    const res = await fetch(`/api/search?${params.toString()}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(apiErrorText(t, err, 'search.errLookup'));
    }
    return res.json();
  };

  // Enter in the rapid field: look the number up in the pinned set and add it.
  // One unambiguous match adds immediately; anything else falls back to the
  // normal result grid rather than guessing which printing was meant. The line
  // may also name a finish and a count (123r, 123x3: utils/rapidEntry.js), which
  // win over the bar's own for that one card.
  const handleRapidAdd = async () => {
    const typed = rapidNumber.trim();
    if (!typed || rapidBusy) return;
    if (!setCodeQuery.trim()) { showToast(t('search.errNoSetCode')); return; }
    const entry = parseRapidEntry(typed, game);
    if (entry.error === 'empty') return;
    if (entry.error === 'quantity') { showToast(t('addFlow.rapidBadCount', { max: MAX_COPIES })); return; }
    setRapidBusy(true);
    try {
      const copies = entry.quantity || parseInt(quantity, 10) || 1;
      let finish = entry.printing || printing;
      let hit = null;
      if (entry.error === 'finish') {
        // A letter for a finish this game does not have. It may be part of the
        // number itself (Magic's promo-pack cards are numbered 123p), so that is
        // looked up as typed, and only a number no card has is refused.
        const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
        const literal = (await lookupInSet(entry.literal)).filter(c => same(c.number, entry.literal));
        if (literal.length !== 1) {
          showToast(t('addFlow.rapidNoFinish', { entry: typed, game: gameLabel(game), finish: t(`printing.${SUFFIX_NAMES[entry.suffix]}`) }));
          return;
        }
        hit = literal[0];
        finish = printing;
      } else {
        const { number } = entry;
        const matches = await lookupInSet(number);
        const exact = matches.filter(c => String(c.number) === number || parseInt(c.number, 10) === parseInt(number, 10));
        hit = exact.length === 1 ? exact[0] : (matches.length === 1 ? matches[0] : null);

        if (!hit) {
          if (matches.length === 0) {
            showToast(t('search.errNoSuchNumber', { number, set: setCodeQuery.toUpperCase() }));
          } else {
            // Ambiguous: show them and let the user pick, keeping the number typed.
            setCards(matches);
            setSearching(true);
            showToast(t('search.pickPrinting', { count: matches.length, number }));
          }
          return;
        }
      }

      const result = await addCardNow(hit, { printing: finish, quantity: copies });
      const entryIds = result.ids && result.ids.length ? result.ids : [result.id];
      setRapidLog(prev => [{ entryIds, card: hit, qty: copies, printing: finish }, ...prev].slice(0, 25));
      setRapidNumber('');
      // Keep the owned badge honest if the card is also on screen.
      setCards(prev => prev.map(c => (c.id === hit.id
        ? { ...c, owned_qty: (c.owned_qty || 0) + copies }
        : c)));
      onAddSuccess();
    } catch (err) {
      console.error(err);
      showToast(err.message || t('search.errAddCardGeneric'));
    } finally {
      setRapidBusy(false);
      // Focus never leaves the field, so the next number can just be typed.
      rapidInputRef.current?.focus();
    }
  };

  const undoRapidAdd = async (entry) => {
    try {
      const results = await Promise.all(entry.entryIds.map(id =>
        // Undoing an add: the copy goes away for good, not to the trash.
        fetch(`/api/collection/${id}?trash=0`, { method: 'DELETE' })
      ));
      if (results.some(res => !res.ok)) { showToast(t('search.errUndo')); return; }
      setRapidLog(prev => prev.filter(e => e !== entry));
      setCards(prev => prev.map(c => (c.id === entry.card.id
        ? { ...c, owned_qty: Math.max(0, (c.owned_qty || 0) - entry.qty) }
        : c)));
      showToast(t('search.removed', { name: displayName(entry.card) }));
      onAddSuccess();
    } catch (err) {
      console.error(err);
      showToast(t('search.errUndoGeneric'));
    }
  };

  const handleLanguageChange = async (newLang) => {
    setLanguage(newLang);
    if (!selectedCard) return;
    const req = printingReq.current.begin();
    try {
      const targetGame = selectedCard.game || game;
      const resp = await fetch(`/api/cards/${encodeURIComponent(selectedCard.id)}/printing?lang=${encodeURIComponent(newLang)}&game=${encodeURIComponent(targetGame)}`, { signal: req.signal });
      if (resp.ok) {
        const localized = await resp.json();
        if (!req.isLatest()) return;
        if (localized && localized.id) {
          setSelectedCard(prev => (prev ? { ...prev, ...localized, language: newLang } : { ...localized, language: newLang }));
          return;
        }
      }
    } catch (e) {
      if (isAbortError(e)) return;
      console.warn('Could not switch to localized printing:', e);
    }
    if (!req.isLatest()) return;
    setSelectedCard(prev => (prev ? { ...prev, language: newLang } : prev));
  };

  const handleGameChange = (newGame) => {
    setGame(newGame);
    setSyntaxError(null);
    setPreconSearch(null);
    // The bars offer only the new game's finishes; one it lacks would be refused.
    const finishes = getPrintings(newGame).map(p => p.value);
    if (!finishes.includes(printing)) setPrinting(finishes[0]);
    if (!isLanguageSupported(newGame, searchLang)) {
      setSearchLang('en');
      setLanguage(langName('en'));
    }
  };

  const openQuickAdd = (card) => {
    setSelectedCard(card);
    setPurchasePrice('');
    // The card itself knows which printing it is, so the copy is recorded in that
    // language rather than defaulting to English and needing a manual correction.
    setLanguage(card.language || langName(searchLang));
    // One copy of the finish the rarity suggests; the steppers add the others.
    const cardGame = card.game || game;
    setFinishCounts(initialFinishCounts(cardGame, guessPrinting(card, cardGame)));

    setIsDrawerOpen(true);
  };

  const openCustomForm = () => setCustomForm({
    name: searching ? query.trim() : '',
    set_name: setCodeQuery.trim() || lastCustomSet.current,
    number: searching ? numberQuery.trim() : '',
    language: langName(searchLang),
  });

  // A card just made joins the results and goes on to the usual add step,
  // unless the form stays open for the next one.
  const onCustomCreated = (card, { another }) => {
    lastCustomSet.current = card.set_name;
    setCustomRound((n) => n + 1);
    setSearching(true);
    setSearchError(null);
    setCards((prev) => [card, ...prev.filter((c) => c.id !== card.id)]);
    if (!another) { setCustomForm(null); openQuickAdd(card); }
  };

  // The drawer's card was edited (the card) or deleted (null).
  const onCustomChanged = (card) => {
    setCustomRound((n) => n + 1);
    if (card) {
      setSelectedCard((prev) => (prev ? { ...prev, ...card } : prev));
      setCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, ...card } : c)));
    } else {
      const gone = selectedCard?.id;
      closeDrawer();
      setCards((prev) => prev.filter((c) => c.id !== gone));
    }
  };

  const closeDrawer = () => {
    // A language lookup still running must not reopen the card it was for.
    printingReq.current.cancel();
    setIsDrawerOpen(false);
    setIsFullScreen(false);
    setSelectedCard(null);
    setFinishCounts({});
    setCondition('Near Mint');
    // Back to the searched language, not hard-coded English: someone adding a run
    // of Japanese cards should not have to re-pick it for every card.
    setLanguage(langName(searchLang));
    setPurchasePrice('');
    setGrader('Raw');
    setGrade('');
    setCertNumber('');
  };
  useEscape(isDrawerOpen, closeDrawer);

  // The drawer's card: its game decides the finishes offered, and the price shown
  // is the first finish being added.
  const drawerGame = selectedCard?.game || game;
  const drawerFinish = leadFinish(finishCounts, drawerGame, guessPrinting(selectedCard, drawerGame));
  const drawerCopies = copiesIn(finishCounts);
  // The rapid bar's reminder of the letters this game takes (123f, 123r...).
  const rapidHints = rapidSuffixHints(game, (p) => gameFinishes.find(f => f.value === p)?.label)
    .map(h => `${h.letter} = ${printingLabel(t, h.printing, game)}`)
    .join(', ');

  // The drawer's add: one request per finish with a count above 0, in turn, each
  // filed against the copies before it. Undo deletes every copy it made. One add
  // at a time: a second click while the requests run would add everything twice.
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
    const cardGame = card.game || game;
    const adds = finishAdds(finishCounts, cardGame);
    if (adds.length === 0) { showToast(t('addFlow.noCopies')); return; }
    const cert = certNumber.trim();
    // A cert number names one slab; the server would refuse the second finish.
    if (grader !== 'Raw' && cert && copiesIn(finishCounts) > 1) { showToast(t('addFlow.certOneCopy')); return; }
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
          location_id: null,
          grader,
          grade: grade === '' ? null : parseFloat(grade),
          cert_number: cert || null
        });
        done.push(add);
        results.push(data || {});
      } catch (err) {
        console.error(err);
        failure = err;
        break;
      }
    }

    // A rejected cert number (already in the collection) explains itself; the
    // generic message would send the user back to re-type a correct number.
    const why = failure ? apiErrorText(t, failure.body, failure.body ? 'search.errAddDb' : 'search.errSave') : null;
    if (done.length === 0) { showToast(why); return; }

    const name = displayName(card);
    const added = mergeAddResults(results);
    const copies = copiesIn(Object.fromEntries(done.map(a => [a.printing, a.quantity])));
    const place = added.placement?.label || null;
    const qty = copies > 1 ? `${copies}× ` : '';
    const finishes = finishSummary(done, (p) => printingLabel(t, p, cardGame));
    let message;
    // Each copy is filed on its own; one with no room stays in Unsorted (`unplaced`).
    if (failure) message = t('addFlow.addedThenFailed', { name, finishes, error: why });
    else if (place && added.unplaced > 0) message = t('scan.addedSomeUnplaced', { qty, name, place, count: added.unplaced });
    else if (!place && added.container_full) message = t('scan.addedFullPlain', { name });
    else if (done.length > 1) message = t('addFlow.addedFinishes', { name, finishes });
    else message = t('search.addedToCollection', { name });
    setCards(prev => prev.map(c => (c.id === card.id ? { ...c, owned_qty: (c.owned_qty || 0) + copies } : c)));
    showToast(message, undoToast(addedUndo(added.ids), {
      showToast, t,
      onDone: () => {
        setCards(prev => prev.map(c => (c.id === card.id ? { ...c, owned_qty: Math.max(0, (c.owned_qty || 0) - copies) } : c)));
        onAddSuccess();
      },
    }));

    // Trigger confetti for rare/valuable cards!
    const rarity = (card.rarity || '').toLowerCase();
    const price = card.price_trend || 0;
    // Loaded on first use, not with the view: most adds never need it.
    if (rarity.includes('holo') || rarity.includes('secret') || rarity.includes('ultra') || price > 10) {
      import('canvas-confetti')
        .then(({ default: confetti }) => confetti({
          particleCount: 150,
          spread: 80,
          origin: { y: 0.6 }
        }))
        .catch(() => { /* decoration only */ });
    }

    onAddSuccess(); // Update stats
    closeDrawer();
  };

  return (
    <div>
      {/* Search Header Panel */}
      <div className="glass-panel" style={{ marginBottom: '2rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
          <h2 style={{ fontSize: '1.25rem', margin: 0, color: 'var(--text-strong)' }}>{t('search.title', { game: gameLabel(game, game === 'custom') })}</h2>
          {showGamePicker() && (
            <div className="sub-nav-tabs" style={{ margin: 0 }}>
              {gameOptions().map(({ value, short }) => (
                <button
                  key={value}
                  type="button"
                  className={`sub-nav-tab ${game === value ? 'active' : ''}`}
                  style={{ padding: '0.4rem 0.9rem', fontSize: '0.8rem' }}
                  onClick={() => handleGameChange(value)}
                >
                  {short}
                </button>
              ))}
            </div>
          )}
        </div>
        <form onSubmit={handleSearch} style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '0.75rem' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('search.cardName')}</label>
              <div style={{ position: 'relative' }}>
                <input
                  type="text"
                  className="input-control"
                  placeholder={t(game === 'custom' ? 'customCard.name' : game === 'mtg' ? 'search.namePlaceholderMtg' : game === 'riftbound' ? 'search.namePlaceholderRiftbound' : 'search.namePlaceholderPokemon')}
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); setSyntaxError(null); }}
                  aria-invalid={syntaxError ? true : undefined}
                  style={{ width: '100%', paddingLeft: '2.5rem' }}
                />
                <Search size={16} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              </div>
              {syntaxError && (
                <div role="alert" style={{ fontSize: '0.75rem', color: 'var(--accent-red)' }}>{syntaxErrorText(t, syntaxError)}</div>
              )}
              {game === 'mtg' && <ScryfallSyntaxHelp context="search" />}
            </div>
          </div>

          {/* auto-fit rather than a fixed 2 columns: language made this row three
              fields wide, and they have to stay usable on a phone. */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              {/* The language of the cards being searched for, not the app's. */}
              <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('search.language')}</label>
              <select
                className="select-control"
                value={searchLang}
                onChange={(e) => {
                  const code = e.target.value;
                  setSearchLang(code);
                  // The copy being added is almost always in the language just
                  // searched, so make that the entry default instead of English.
                  setLanguage(langName(code));
                  // Set codes do not carry across languages (JP has sets the West
                  // never got), so a stale code would search a set that is not there.
                  setSetCodeQuery('');
                }}
              >
                {getLanguagesForGame(game).map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
              </select>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('search.cardNumber')}</label>
              <input
                type="text"
                className="input-control"
                placeholder={t('search.numberPlaceholder')}
                value={numberQuery}
                onChange={(e) => setNumberQuery(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('search.sets')}</label>
              <input
                type="text"
                className="input-control"
                list="known-set-codes"
                placeholder={t(game === 'custom' ? 'customCard.set' : game === 'mtg' ? 'search.setsPlaceholderMtg' : game === 'riftbound' ? 'search.setsPlaceholderRiftbound' : 'search.setsPlaceholderPokemon')}
                value={setCodeQuery}
                onChange={(e) => setSetCodeQuery(e.target.value)}
              />
              {/* Native datalist: free typeahead over every known set, no
                  dropdown component and no extra dependency. */}
              <datalist id="known-set-codes">
                {knownSets.map(s => <option key={s.code} value={s.code}>{s.name}</option>)}
              </datalist>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary" style={{ flex: '1 1 220px' }}>
              <Search size={18} />
              {t(game === 'custom' ? 'common.search' : 'search.submit')}
            </button>
            <button
              type="button"
              className={`btn ${rapidMode ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => {
                const next = !rapidMode;
                setRapidMode(next);
                if (next) setTimeout(() => rapidInputRef.current?.focus(), 0);
              }}
              title={t('search.rapidHint')}
              style={{ flex: '0 1 auto' }}
            >
              <Zap size={18} />
              {t(rapidMode ? 'search.rapidOn' : 'search.rapid')}
            </button>
            {game === 'custom' && (
              <button type="button" className="btn btn-secondary" onClick={openCustomForm} style={{ flex: '0 1 auto' }}>
                <Plus size={18} />
                {t('customCard.createTitle')}
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Rapid add: type a number, press Enter, next. */}
      {rapidMode && (
        <div className="glass-panel" style={{ marginBottom: '1.5rem', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem', borderLeft: '4px solid var(--accent-yellow)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <Zap size={18} style={{ color: 'var(--accent-yellow)' }} />
            <strong style={{ color: 'var(--text-strong)', fontSize: '0.95rem' }}>
              {setCodeQuery ? t('search.rapidToSet', { set: setCodeQuery.toUpperCase() }) : t('search.rapid')}
            </strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              {t(setCodeQuery ? 'search.rapidReady' : 'search.rapidNeedsSet')}
            </span>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              ref={rapidInputRef}
              type="text"
              // Text, not a number pad: a number can end in a finish letter (123r)
              // or carry a count (123x3).
              inputMode="text"
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              className="input-control"
              placeholder={t('search.rapidNumberPlaceholder')}
              value={rapidNumber}
              // Never disabled mid-add: disabling blurs the field, and the
              // refocus would land on a still-disabled element, forcing a click
              // back in for every card. Re-entry is guarded in the handler.
              disabled={!setCodeQuery}
              onChange={(e) => setRapidNumber(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleRapidAdd(); } }}
              style={{ flex: '1 1 180px', fontSize: '1.1rem', fontWeight: 700 }}
            />
            <select className="select-control" value={condition} onChange={(e) => setCondition(e.target.value)} style={{ fontSize: '0.75rem', maxWidth: '150px' }}>
              {CONDITIONS.map(c => <option key={c} value={c}>{conditionLabel(t, c)}</option>)}
            </select>
            <select className="select-control" value={printing} onChange={(e) => setPrinting(e.target.value)} style={{ fontSize: '0.75rem', maxWidth: '150px' }}>
              {gameFinishes.map(p => <option key={p.value} value={p.value}>{printingLabel(t, p.value, game)}</option>)}
            </select>
            <input
              type="number"
              min="1"
              className="input-control"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleRapidAdd(); } }}
              title={t('search.copiesPerEnter')}
              style={{ width: '80px', fontSize: '0.75rem' }}
            />
            {rapidBusy && <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('search.adding')}</span>}
          </div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', lineHeight: 1.4 }}>
            {rapidHints && <span>{t('addFlow.rapidHintFinishes', { list: rapidHints })} </span>}
            <span>{t('addFlow.rapidHintCount')}</span>
          </div>

          {rapidLog.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', maxHeight: '220px', overflowY: 'auto' }}>
              <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                {t('search.addedThisSession', { count: rapidLog.length })}
              </div>
              {rapidLog.map(entry => (
                <div key={entry.entryIds[0]} style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', background: 'rgba(255,255,255,0.02)', padding: '0.35rem 0.6rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)' }}>
                  <CardImage card={entry.card} alt="" style={{ width: '28px', borderRadius: '3px' }} />
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-strong)', fontWeight: 600, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    #{entry.card.number} {displayName(entry.card)}
                    {/* The finish, so a 123r reads back as the reverse holo it added. */}
                    {entry.printing && (
                      <span style={{ fontWeight: 500, color: entry.printing === 'Normal' ? 'var(--text-muted)' : 'var(--accent-yellow)' }}>
                        {' · '}{printingLabel(t, entry.printing, entry.card.game || game)}
                      </span>
                    )}
                    {entry.qty > 1 ? ` ×${entry.qty}` : ''}
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ fontSize: '0.7rem', padding: '0.2rem 0.5rem' }}
                    onClick={() => undoRapidAdd(entry)}
                  >
                    <Undo2 size={12} /> {t('search.undo')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {searchError && (
        <div className="glass-panel" style={{ borderLeft: '4px solid var(--accent-red)', background: 'rgba(239, 68, 68, 0.08)', padding: '1.25rem', marginBottom: '1.5rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--accent-red)', display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0 }}>
            <ShieldAlert size={18} />
            {t(`searchErr.${searchError}.title`)}
          </h3>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.4 }}>
            {t(`searchErr.${searchError}.body`)}
            {/* Scryfall needs no API key, so never point an MTG search at pokemontcg.io. */}
            {SEARCH_ERRORS[searchError].keyHint && game === 'pokemon' && (
              <> {t('searchErr.keyHint')} <a href="https://dev.pokemontcg.io/" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-yellow)', textDecoration: 'underline' }}>pokemontcg.io</a></>
            )}
          </p>
          {setActiveTab && SEARCH_ERRORS[searchError].keyHint && game === 'pokemon' && (
            <button 
              type="button" 
              className="btn btn-secondary" 
              onClick={() => setActiveTab('settings')}
              style={{ width: 'fit-content', padding: '0.35rem 0.75rem', fontSize: '0.75rem', marginTop: '0.25rem' }}
            >
              {t('searchErr.goToSettings')}
            </button>
          )}
        </div>
      )}

      {game === 'riftbound' && <RiotNotice style={{ margin: '0 0 1rem' }} />}

      <PreconMatches game={game} search={preconSearch} showToast={showToast} onImported={onDataChanged || onAddSuccess} />

      {/* Loading state */}
      {/* Only when there is nothing to show: a new search over existing results
          keeps them on screen, dimmed, until its answer replaces them. */}
      {loading && cards.length === 0 && <div className="spinner"></div>}

      {/* Filters and Sorting Panel */}
      {cards.length > 0 && (
        <div className="glass-panel" style={{ marginBottom: '1.5rem', padding: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem', alignItems: 'end' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>{t(game === 'riftbound' ? 'search.filterDomain' : 'search.filterType')}</label>
              <select className="select-control" value={filterType} onChange={e => setFilterType(e.target.value)}>
                <option value="">{t('collection.allTypes')}</option>
                {uniqueTypes.map(type => <option key={type} value={type}>{type}</option>)}
              </select>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('search.filterRarity')}</label>
              <select className="select-control" value={filterRarity} onChange={e => setFilterRarity(e.target.value)}>
                <option value="">{t('collection.allRarities')}</option>
                {uniqueRarities.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>{t(game === 'riftbound' ? 'search.filterCardType' : 'search.filterSupertype')}</label>
              <select className="select-control" value={filterSupertype} onChange={e => setFilterSupertype(e.target.value)}>
                <option value="">{t('collection.allSupertypes')}</option>
                {uniqueSupertypes.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('search.sortBy')}</label>
              <select className="select-control" value={sortBy} onChange={e => setSortBy(e.target.value)}>
                {['relevance', 'name-asc', 'name-desc', 'price-asc', 'price-desc', 'number-asc', 'number-desc']
                  .map(key => <option key={key} value={key}>{t(`search.sort.${key}`)}</option>)}
              </select>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('search.cardsPerPage')}</label>
              <select className="select-control" value={pageSize} onChange={e => changePageSize(parseInt(e.target.value, 10))}>
                {[30, 60, 120, 250].map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
          </div>
          <div style={{ marginTop: '0.75rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              {t('search.showingMatches', { shown: filteredAndSortedCards.length, count: total != null ? total : cards.length })}
              {total != null && cards.length < total ? ` ${t('search.loadedSuffix', { loaded: cards.length })}` : ''}
            </span>
            {/* Same control, label and icon as the collection's select toggle. */}
            <button
              type="button"
              className={`btn ${selectMode ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
              style={{ fontSize: '0.8rem', padding: '0.4rem 0.9rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
              title={t('collection.selectHint')}
            >
              <MousePointerClick size={14} />
              {t(selectMode ? 'bulk.done' : 'collection.select')}
            </button>
          </div>
        </div>
      )}

      {/* Bulk add bar — the collection's bulk bar, with this screen's actions. */}
      {selectMode && (
        <SelectionBar
          count={selectedIds.size}
          total={filteredAndSortedCards.length}
          onSelectAll={() => setSelectedIds(new Set(filteredAndSortedCards.map(c => c.id)))}
          onClear={clearSelection}
          onDone={exitSelectMode}
        >
          <BarDivider />
          <select className="select-control" value={condition} onChange={(e) => setCondition(e.target.value)} style={{ fontSize: '0.72rem', maxWidth: '150px', padding: '0.3rem 0.4rem' }}>
            {CONDITIONS.map(c => <option key={c} value={c}>{conditionLabel(t, c)}</option>)}
          </select>
          {/* Only the finishes of the game being searched: a Magic card is never
              a Reverse Holofoil, and the server refuses one. */}
          <select className="select-control" value={printing} onChange={(e) => setPrinting(e.target.value)} style={{ fontSize: '0.72rem', maxWidth: '150px', padding: '0.3rem 0.4rem' }}>
            {gameFinishes.map(p => <option key={p.value} value={p.value}>{printingLabel(t, p.value, game)}</option>)}
          </select>
          <input
            type="number"
            min="1"
            className="input-control"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            title={t('search.copiesEachSelected')}
            style={{ fontSize: '0.72rem', width: '70px', padding: '0.3rem 0.4rem' }}
          />
          <button
            className="btn btn-primary"
            style={{ fontSize: '0.72rem', padding: '0.3rem 0.6rem' }}
            disabled={bulkAdding || selectedIds.size === 0}
            onClick={handleBulkAdd}
          >
            {bulkAdding ? t('search.adding') : t('search.addN', { count: selectedIds.size })}
          </button>
          <AddSelectedToWishlist
            cardIds={() => filteredAndSortedCards.filter(c => selectedIds.has(c.id)).map(c => c.id)}
            showToast={showToast}
            disabled={selectedIds.size === 0}
            style={{ fontSize: '0.72rem', padding: '0.3rem 0.6rem' }}
          />
          <AddToListSelect
            cardIds={() => filteredAndSortedCards.filter(c => selectedIds.has(c.id)).map(c => c.id)}
            game={game}
            showToast={showToast}
            disabled={selectedIds.size === 0}
            style={{ fontSize: '0.72rem', maxWidth: '160px', padding: '0.3rem 0.4rem' }}
          />
        </SelectionBar>
      )}

      {/* Search Results Grid */}
      {cards.length > 0 && filteredAndSortedCards.length > 0 && (
        <div className="card-grid" aria-busy={loading} style={loading ? { opacity: 0.55, transition: 'opacity 0.15s' } : undefined}>
          {filteredAndSortedCards.map((card) => {
            const glowClass = (card.types && card.types[0]) ? `type-glow-${card.types[0].toLowerCase()}` : 'type-glow-normal';
            const isSelected = selectedIds.has(card.id);
            return (
              <div
                key={card.id}
                className="tcg-card"
                style={{ cursor: 'pointer', touchAction: 'pan-y' }}
                role="button"
                tabIndex={0}
                aria-pressed={selectMode ? isSelected : undefined}
                onClick={(e) => handleCardClick(card, e)}
                onKeyDown={onActivateKey((e) => handleCardClick(card, e))}
                {...pressHandlers(card.id)}
              >
                <div className={`tcg-card-inner ${glowClass}`} style={isSelected ? { outline: '3px solid var(--accent-red)', outlineOffset: '2px' } : undefined}>
                  {/* Same check bubble the collection uses for selection. */}
                  {selectMode && (
                    <div style={{ position: 'absolute', top: '6px', right: '6px', zIndex: 20, width: '22px', height: '22px', borderRadius: '50%', background: isSelected ? 'var(--accent-red)' : 'rgba(0,0,0,0.6)', border: '2px solid #fff', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-strong)', fontSize: '0.8rem', fontWeight: 900 }}>{isSelected ? '✓' : ''}</div>
                  )}
                  <CardImage card={card} className="tcg-card-image" loading="lazy" draggable={false} />
                  {/* Already-in-the-binder count, so a set browse doesn't invite
                      re-adding what the user already has. */}
                  {card.owned_qty > 0 && (
                    <div style={{ position: 'absolute', top: '8px', left: '8px', background: 'var(--accent-green, #22c55e)', color: '#04210f', padding: '2px 6px', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '3px', fontSize: '0.65rem', fontWeight: 800 }}>
                      <Check size={10} /> {card.owned_qty}
                    </div>
                  )}
                  {!selectMode && <WishlistHeart card={card} showToast={showToast} />}
                  {!selectMode && (
                    <div style={{ position: 'absolute', bottom: '8px', right: '8px', background: 'rgba(0,0,0,0.85)', padding: '2px 6px', borderRadius: '4px', border: '1px solid var(--border-glass-hover)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <Plus size={10} style={{ color: 'var(--accent-red)' }} />
                      <span style={{ fontSize: '0.65rem', fontWeight: 700 }}>{t('search.quickAdd')}</span>
                    </div>
                  )}
                </div>
                <div className="tcg-card-info">
                  <div className="tcg-card-name">{displayName(card)}</div>
                  {/* Second line only when the localized name needs help: the
                      English name where a provider gives us one (Magic always
                      does), otherwise the set code — language-independent, and the
                      only handle you have on a card whose name you can't read. */}
                  {translatedName(card) ? (
                    <div style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {translatedName(card)}
                    </div>
                  ) : !isEnglish(card.language) && setReference(card) ? (
                    <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', fontFamily: 'monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {setReference(card)}
                    </div>
                  ) : null}
                  <div className="tcg-card-meta">
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '70%' }}>{card.set_name}</span>
                    {hasFeature(card.game || game, 'prices') && <span className="tcg-card-price"><Price value={card.price_trend} currency={card.price_currency} /></span>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Load More */}
      {!loading && hasMore && cards.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'center', margin: '1.5rem 0' }}>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={loadingMore}
            onClick={() => runSearch(page + 1)}
          >
            {loadingMore ? t('common.loading') : t('search.loadMore', { count: pageSize })}
          </button>
        </div>
      )}

      {/* Filtered Empty State */}
      {!loading && cards.length > 0 && filteredAndSortedCards.length === 0 && (
        <div className="glass-panel" style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '3rem 1.5rem', marginBottom: '2rem' }}>
          <p>{t('search.noFilterMatches')}</p>
        </div>
      )}

      {/* Empty State */}
      {!loading && searching && !searchError && cards.length === 0 && (
        <div className="glass-panel" style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '3rem 1.5rem' }}>
          <p role={searchPending ? 'status' : undefined}>
            {searchPending ? t('search.cataloguePending', { game: gameLabel(game) }) : t('search.noQueryMatches')}
          </p>
          {game === 'custom' && (
            <button type="button" className="btn btn-primary" onClick={openCustomForm}>
              <Plus size={16} /> {t('customCard.createTitle')}
            </button>
          )}
        </div>
      )}

      {customForm && (
        <CustomCardForm initial={customForm} showToast={showToast} onSaved={onCustomCreated} onClose={() => setCustomForm(null)} />
      )}

      {/* Drawer Dialog Backdrop */}
      {/* Pointer-only dismissal; Esc is the keyboard twin (useEscape above). */}
      <div role="presentation" className={`drawer-backdrop ${isDrawerOpen ? 'open' : ''}`} onClick={closeDrawer}></div>

      {/* Quick Add Drawer Sheet */}
      <div className={`quick-add-drawer ${isDrawerOpen ? 'open' : ''}`}>
        {selectedCard && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', width: '100%', maxWidth: '100%', boxSizing: 'border-box', overflow: 'hidden' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem', width: '100%', maxWidth: '100%', boxSizing: 'border-box' }}>
              <div style={{ minWidth: 0, flex: 1, overflow: 'hidden' }}>
                <h3 style={{ color: 'var(--text-strong)', fontSize: '1.25rem', margin: 0, wordBreak: 'break-word' }}>{t('search.addCardTitle')}</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0.25rem 0 0 0', wordBreak: 'break-word' }}>
                  {getCardDisplayName(selectedCard.name, language, selectedCard.printed_name, selectedCard.game || game)}
                  {translatedName(selectedCard) && <span style={{ color: 'var(--text-muted)' }}> ({translatedName(selectedCard)})</span>}
                  {' '}({selectedCard.set_name}
                  {/* Code only where the set name isn't readable to an English speaker. */}
                  {!isEnglish(selectedCard.language) && setCode(selectedCard) ? ` / ${setCode(selectedCard)}` : ''}
                  {selectedCard.number ? ` • #${selectedCard.number}` : ''})
                </p>
              </div>
              <button type="button" className="btn btn-secondary btn-icon-only" onClick={closeDrawer} aria-label={t('common.close')} style={{ borderRadius: '50%', flexShrink: 0 }}>
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', background: 'rgba(255, 255, 255, 0.02)', padding: '0.75rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)', width: '100%', maxWidth: '100%', boxSizing: 'border-box', overflow: 'hidden' }}>
              {/* Tap the art to enlarge, same as the collection inspector. */}
              <div
                role="button"
                tabIndex={0}
                aria-label={t('inspector.fullScreen')}
                onClick={() => setIsFullScreen(true)}
                onKeyDown={onActivateKey(() => setIsFullScreen(true))}
                title={t('inspector.zoomHint')}
                style={{ position: 'relative', flexShrink: 0, cursor: 'pointer', lineHeight: 0 }}
              >
                <CardImage card={selectedCard} style={{ width: '75px', aspectRatio: 0.718, objectFit: 'cover', borderRadius: 'var(--radius-sm)', boxShadow: '0 4px 10px rgba(0,0,0,0.3)' }} />
                <div style={{
                  position: 'absolute', bottom: '4px', right: '4px',
                  background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(6px)',
                  padding: '2px 4px', borderRadius: '4px', color: '#fff',
                  display: 'flex', alignItems: 'center', pointerEvents: 'none',
                  border: '1px solid rgba(255,255,255,0.15)'
                }}>
                  <Maximize2 size={11} />
                </div>
              </div>
              <div style={{ minWidth: 0, flex: 1, overflow: 'hidden' }}>
                {hasFeature(drawerGame, 'prices') && (<>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('search.tcgMarketPrice', { printing: printingLabel(t, drawerFinish, drawerGame) })}</div>
                <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--accent-yellow)', overflow: 'hidden', textOverflow: 'ellipsis' }}><Price value={resolveCardPrice(selectedCard, drawerFinish)} currency={selectedCard.price_currency} /></div>
                </>)}
                {selectedCard.rarity && <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{t('search.rarityLabel')} <span style={{ color: 'var(--text-strong)', fontWeight: 600 }}>{selectedCard.rarity}</span></div>}
              </div>
            </div>

            {drawerGame === 'custom' && (
              <CustomCardActions key={selectedCard.id} cardId={selectedCard.id} showToast={showToast} onChanged={onCustomChanged} />
            )}

            <form onSubmit={handleSubmit} style={{ width: '100%', maxWidth: '100%', boxSizing: 'border-box' }}>
              {/* Copies per finish in place of one quantity and one finish, so a
                  normal and a reverse holo of the same card are one add. */}
              <div style={{ marginBottom: '1.25rem' }}>
                <FinishQuantities game={drawerGame} counts={finishCounts} onChange={setFinishCounts} card={selectedCard} />
              </div>
              <CardEntryFields
                showQuantity={false} showPrinting={false}
                purchasePrice={purchasePrice} condition={condition} language={language}
                onPurchasePrice={setPurchasePrice} onCondition={setCondition} onLanguage={handleLanguageChange}
                pricePlaceholder={paidPlaceholder}
                game={drawerGame}
                grader={grader} grade={grade} certNumber={certNumber}
                onGrader={setGrader} onGrade={setGrade} onCertNumber={setCertNumber}
              />

              <div className="quick-add-footer" style={{ marginTop: '1.25rem', paddingTop: '1rem' }}>
                <div className="quick-add-footer-actions">
                  <button type="button" className="btn btn-secondary" onClick={closeDrawer}>{t('common.cancel')}</button>
                  <WishlistHeart card={selectedCard} showToast={showToast} variant="button" size={14} />
                  <AddToListSelect cardIds={[selectedCard.id]} game={drawerGame} showToast={showToast} />
                  <button type="submit" className="btn btn-primary" disabled={drawerCopies === 0 || drawerAdding}>
                    {drawerAdding ? t('search.adding') : t('addFlow.addCopies', { count: drawerCopies })}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Outside the drawer on purpose: .quick-add-drawer is transformed, and a
          transformed ancestor becomes the containing block for position:fixed,
          which would trap this overlay inside the drawer instead of the page. */}
      {isFullScreen && selectedCard && (
        <CardImageZoom card={selectedCard} onClose={() => setIsFullScreen(false)} />
      )}
    </div>
  );
}

export default CardSearch;
