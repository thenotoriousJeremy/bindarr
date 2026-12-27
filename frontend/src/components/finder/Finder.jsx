import { Suspense, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Camera, Search, X } from 'lucide-react';
import FinderPanel from './FinderPanel';
import { useFinder } from './useFinder';
import { isSlab, useCardActions } from './useCardActions';
import { copyToAdd, lineOfName, nextRow, remember, rowsOf } from '../../utils/finder';
import { findParam } from '../../utils/routes';
import { setTabParam } from '../../utils/router';
import { lastGame, useCurrentGame } from '../../utils/currentGame';
import { hasBoosters } from '../../utils/games';
import { switchGame } from '../../utils/switchGame';
import { saySwitched } from '../../utils/useAdoptGame';
import { usePhone } from '../../utils/useMediaQuery';
import { useSeenArea } from '../../utils/useSeenArea';
import { useBackGuard } from '../../utils/useBackGuard';
import { lazyWithReload } from '../../utils/lazyWithReload';
import { openModals } from '../../utils/modalBehavior';
import { IN_A_FIELD } from '../../utils/useShortcuts';
import { useT } from '../../utils/i18n';

// The pop-up and the add form, with the charts and fields they bring.
const OpenedCard = lazyWithReload(() => import('./OpenedCard'));

// The search box in the header of every page: any card, from anywhere, and the user's
// own copies, sets, boxes and decks with it. It keeps the focus and has the keys:
//
//   /            from anywhere but a field: into the box. Ctrl K: from anywhere
//   up, down     through what was found; Enter opens the chosen one
//   +            one more of the chosen card
//   right, left  into the printings of a name and back (Magic)
//   Esc          closes, and closing empties the box
//
// A card opened from it lies over it: closed again, what was found is still there.
//
// On a phone it fills the screen while it is open, nothing is chosen before it is
// pressed, and Enter shows every result.
//
// It looks in the game the app is in. In All games it looks in each, with a section for
// each that has something; a name's printings then take the place of what was found, as
// they do on a phone.
//
// `results` is the line of the results page while that is the page shown: the box
// then says what its results are of. `owner` names the account, for the searches this
// browser remembers. `nav` has App's ways to other pages. `ref` gives focus().
export default function Finder({ ref, owner, offline, results = null, onUpdate, showToast, nav, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  const phone = usePhone();
  const game = useCurrentGame();
  const beside = !phone && !!game; // room for a name's printings
  const base = useId();
  const wrap = useRef(null);
  const input = useRef(null);

  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(null);   // null: nothing typed since it was closed
  const [chosen, setChosen] = useState([]);   // row ids, the first that is there counts
  const [picked, setPicked] = useState(null); // the name whose printings are shown
  const [sort, setSort] = useState('cheap');
  const [said, setSaid] = useState(null);
  const [justAdded, setJustAdded] = useState(null);
  const [opened, setOpened] = useState(null);
  const [stamp, setStamp] = useState(0);
  const isOpen = useRef(false);
  isOpen.current = open;
  const changed = useRef(false);
  const stamps = useRef(0);
  const waiting = useRef(null);
  const byKey = useRef(false);

  const line = typed ?? results ?? '';
  const empty = !line.trim();
  const { answer, error, settled, answered, sections, printings } = useFinder({ on: open, game, line, owner, offline, phone, beside, picked, sort, stamp });

  const ask = () => { stamps.current += 1; setStamp(stamps.current); return stamps.current; };
  // The page behind is told once the box is closed: it cannot be seen before.
  const onChanged = () => { if (isOpen.current) changed.current = true; else onUpdate(); return ask(); };
  const say = (what) => {
    if (isOpen.current) setSaid(what);
    else showToast(what.text, what.undo && { onAction: what.undo });
  };
  const actions = useCardActions({ game, chips: answer?.chips, answered, onChanged, say });

  // ---- what is chosen

  const inPlace = !!printings && !beside;
  const listed = inPlace ? printings.rows : rowsOf(sections);
  const everyRow = printings && beside ? [...listed, ...printings.rows] : listed;
  const row = chosen.map(id => everyRow.find(r => r.id === id)).find(Boolean) || (!empty && !phone && everyRow[0]) || null;
  const rowId = (r) => `${base}-${everyRow.findIndex(x => x.id === r.id)}`;
  const choose = (r) => {
    setChosen([r.id]);
    if (r.kind === 'name' && beside) setPicked(r.name);
  };
  // Kept in sight when the keys moved it.
  const chosenId = row?.id;
  useLayoutEffect(() => {
    if (!byKey.current || !chosenId) return;
    byKey.current = false;
    wrap.current?.querySelector('[role="row"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [chosenId]);

  // ---- opening and closing

  const show = () => setOpen(true);
  const close = () => {
    setOpen(false);
    setTyped(null);
    setChosen([]);
    setPicked(null);
    setSaid(null);
    setJustAdded(null);
    waiting.current = null;
    if (changed.current) { changed.current = false; onUpdate(); }
    if (phone) input.current?.blur();
  };
  // The phone's own way back: from a name's printings to the names, then out.
  const backToNames = () => { setPicked(null); setChosen([]); };
  useBackGuard(open && phone, close);
  useBackGuard(open && phone && inPlace, backToNames);
  const edit = (next) => {
    setTyped(next);
    setChosen([]);
    setPicked(null);
    setSaid(null);
    setJustAdded(null);
    setOpen(true);
  };
  const focus = useCallback(() => {
    input.current?.focus();
    input.current?.select();
    setOpen(true);
  }, []);
  useImperativeHandle(ref, () => ({ focus }), [focus]);

  // On a phone the open box covers the page, bars and all, down to the keyboard.
  useSeenArea(wrap, open && phone);
  useLayoutEffect(() => {
    const header = wrap.current?.closest('.app-header');
    header?.classList.toggle('finder-open', open);
    return () => header?.classList.remove('finder-open');
  }, [open]);

  // A press anywhere else on the page closes it, not one in an opened card or on a
  // message. (On the dimmed page, a whole click does: what is under it must not get the
  // rest of one.)
  const closeNow = useRef(close);
  closeNow.current = close;
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!openModals.length && !wrap.current?.contains(e.target) && !e.target.closest?.('.finder-dim, .toast-region')) closeNow.current(); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.altKey || openModals.length) return;
      if (e.ctrlKey || e.metaKey) { if (e.shiftKey || e.key.toLowerCase() !== 'k') return; } else if (e.key !== '/' || e.target.closest?.(IN_A_FIELD)) return;
      e.preventDefault();
      focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focus]);

  // ---- what a press does

  // The page of results is of one game: this one, or the first that has something.
  const seeAll = (scope = 'all', its = game || sections[0]?.game || lastGame(), text = line) => {
    if (!text.trim()) return;
    const found = text === line && { have: answer?.have?.copies, all: answer?.cards?.total ?? answer?.names?.total };
    if (settled && answer) remember(owner, game || 'all', { q: text, ...found });
    close();
    setTabParam('find', findParam({ game: its, q: text, scope }));
    nav.goTab('find');
  };
  const gameOf = (r) => r.of?.game || game;
  const openCard = (what, r) => {
    if (r) remember(owner, gameOf(r), { id: r.card.id });
    if (phone) input.current?.blur();
    setSaid(null);
    setOpened(what);
  };
  const openCopies = (r) => openCard(r.stack.rows ? { rows: r.stack.rows } : { entries: r.stack.entries }, r);
  const openOne = (r) => {
    const its = gameOf(r);
    const { chips } = r.of || answer;
    openCard(r.entries.length ? { entries: r.entries } : { add: true, card: { ...r.card, game: its }, start: (one) => copyToAdd(one, chips, its) }, r);
  };
  const go = (where) => { setOpened(null); close(); where(); };
  const goWith = (where) => where && ((...args) => go(() => where(...args)));

  const press = {
    own: openCopies,
    card: openOne,
    printing: openOne,
    set: (r) => go(() => nav.openSet({ setId: r.set.id, game: gameOf(r), lang: 'en' })),
    place: ({ place }) => go(() => nav.openPlace(place.id)),
    deck: ({ deck }) => go(() => nav.openDeck(deck.id)),
    line: ({ q }) => edit(q),
    name: (r) => { setChosen([r.id]); setPicked(r.name); },
    game: (r) => {
      switchGame(r.game);
      edit(line);
      saySwitched(t, { game: r.game, before: game, back: () => switchGame(game) });
    },
  };
  // Enter on a name opens it: a copy they have, else the first of its printings.
  const openChosen = (r) => {
    const one = r.kind === 'name' && printings?.name === r.name && (printings.rows.find(p => p.have > 0) || printings.rows[0]);
    if (one) openOne(one);
    else press[r.kind](r);
  };

  const rowActions = {
    countOf: actions.countOf,
    add: (r) => {
      const id = actions.add(r);
      setChosen([id, r.id]);
      setJustAdded(r.kind === 'own' ? null : id);
      remember(owner, gameOf(r), { id: r.card.id });
    },
    remove: (r) => {
      actions.remove(r);
      setChosen([r.id, `card|${r.card.id}`]);
      setJustAdded(null);
    },
  };

  // ---- the keys

  const act = (what) => {
    if (what === 'open') { if (row) openChosen(row); else seeAll(); } else if (row?.card) { if (isSlab(row)) openCopies(row); else rowActions.add(row); }
  };
  // Pressed before the answer to what is typed was in: done once it is.
  const soon = (what) => { if (settled) act(what); else waiting.current = { what, line }; };
  useEffect(() => {
    const w = waiting.current;
    if (!settled || !w) return;
    waiting.current = null;
    if (w.line === line) act(w.what);
  });

  const move = (step) => {
    const among = row?.kind === 'printing' ? printings.rows : listed;
    const id = nextRow(among, row?.id, step);
    if (id == null) return;
    byKey.current = true;
    choose(among.find(r => r.id === id));
  };

  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return;
    const done = (fn) => { e.preventDefault(); fn(); };
    const atEnd = e.target.selectionStart === line.length && e.target.selectionEnd === line.length;
    switch (e.key) {
      case 'ArrowDown': done(() => (open ? move(1) : show())); break;
      case 'ArrowUp': if (open) done(() => move(-1)); break;
      case 'Enter':
        if (open && !phone && (row || !settled) && !(empty && !row)) done(() => soon('open'));
        else done(() => seeAll());
        break;
      case '+':
        if (open && !phone && !empty && !offline && (!settled || row?.card)) done(() => soon('add'));
        break;
      case 'ArrowRight':
        if (!open || !atEnd || row?.kind !== 'name') break;
        if (!beside) done(() => press.name(row));
        else if (printings?.rows.length) done(() => { byKey.current = true; setChosen([printings.rows[0].id]); });
        break;
      case 'ArrowLeft':
        if (open && row?.kind === 'printing') done(() => { byKey.current = true; if (!beside) setPicked(null); setChosen([`name|${printings.name}`]); });
        break;
      default:
    }
  };
  // From anywhere in it: the box, a chip, the order of the printings. The panel goes
  // first, then what is typed, then the focus, so that single letters are shortcuts again.
  const onEscape = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (open) { close(); if (!phone) input.current?.focus(); } else if (line) setTyped(''); else input.current?.blur();
  };
  // Focus gone to something else on the page. (To nothing: the window was left, or a
  // pressed chip is gone. To a dialog: a card was opened.)
  const onBlur = (e) => {
    if (!e.relatedTarget || wrap.current.contains(e.relatedTarget) || e.relatedTarget.closest('[role="dialog"]')) return;
    if (open) close(); else setTyped(null);
  };

  const refocus = () => { if (!phone) input.current?.focus(); };
  const on = {
    open: (r) => { press[r.kind](r); if (r.kind === 'name' || r.kind === 'line' || r.kind === 'game') refocus(); },
    line: (next) => { edit(next); refocus(); },
    seeAll,
    sets: () => go(() => nav.goTab('sets')),
    printings: ({ name, of }) => seeAll('all', of.game, lineOfName(name, of)),
    names: backToNames,
    sort: (next) => { setSort(next); refocus(); },
    retry: () => { ask(); refocus(); },
    scan: () => go(nav.scan),
    create: (name) => go(() => nav.createCard(name)),
    change: ({ added }) => openCard({ entries: added, edit: true }),
    scroll: () => { if (phone) input.current?.blur(); },
  };

  return (<>
    {/* The panel's mouse presses leave the focus in the box, where the keys are. */}
    {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
    <div ref={wrap} className={`finder${open ? ' is-open' : ''}`} onKeyDown={onEscape} onBlur={onBlur}>
      <div className="finder-row-top">
        {open && phone && (
          <button type="button" className="finder-back" onClick={close} aria-label={t('finder.back')}><ArrowLeft size={22} aria-hidden="true" /></button>
        )}
        <div className="finder-box" role="search">
          <Search size={18} aria-hidden="true" className="finder-glass" />
          <input
            ref={input}
            type="text"
            role="combobox"
            className="finder-input"
            value={line}
            placeholder={t(game ? 'finder.placeholder' : 'finder.placeholderEvery')}
            aria-label={t('finder.label')}
            aria-expanded={open}
            aria-haspopup="grid"
            aria-autocomplete="list"
            aria-controls={open ? `${base}-panel` : undefined}
            aria-activedescendant={open && row ? rowId(row) : undefined}
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={200}
            onChange={(e) => edit(e.target.value)}
            onClick={show}
            onKeyDown={onKeyDown}
          />
          {line ? (
            <button type="button" className="finder-tool" onClick={() => { edit(''); input.current?.focus(); }} aria-label={t('common.clearSearch')} title={t('common.clearSearch')}><X size={18} aria-hidden="true" /></button>
          ) : !phone && <kbd className="finder-hint" aria-hidden="true">/</kbd>}
          {hasBoosters(game) && <button type="button" className="finder-tool" onClick={on.scan} aria-label={t('finder.scan')} title={t('finder.scan')}><Camera size={19} aria-hidden="true" /></button>}
        </div>
      </div>
      {open && (
        // eslint-disable-next-line jsx-a11y/no-static-element-interactions
        <div className="finder-drop" onMouseDown={(e) => { if (!e.target.closest('select')) e.preventDefault(); }}>
          <FinderPanel
            id={`${base}-panel`} rowId={rowId} chosen={row?.id} line={line} game={game}
            answer={answer} error={error} settled={settled} offline={offline} phone={phone}
            sections={sections} printings={printings} beside={beside} sort={sort}
            said={said} actions={rowActions} justAdded={justAdded} on={on}
          />
        </div>
      )}
      {/* The rest of the page, dimmed. Out of the header, which stays as it is. */}
      {open && !phone && createPortal(
        // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
        <div className="finder-dim" onClick={close} />,
        document.body
      )}
    </div>
    {opened && (
      <Suspense fallback={null}>
        <OpenedCard what={opened} onClose={() => setOpened(null)} onChanged={onChanged} showToast={showToast}
          onShowCopy={goWith(nav.showCopy)} onProposeTrade={goWith(onProposeTrade)} onViewTrade={goWith(onViewTrade)} />
      </Suspense>
    )}
  </>);
}
