import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, LayoutGrid, List, ListFilter, MousePointerClick, Table2, X } from 'lucide-react';
import VirtualGrid from '../VirtualGrid';
import CardPanel from '../card/CardPanel';
import { SelectHead } from '../SelectionBar';
import CollectionTable from '../CollectionTable';
import Modal from '../Modal';
import CardsHead from './CardsHead';
import CopyBar from './CopyBar';
import CopyFilters from './CopyFilters';
import { CollectionRow, CollectionTile } from './CopyTile';
import { SORT_KEYS, copiesIn, describeCopies, filterCopies, filtersOn, inScope, sortCopies, stackOptionsOf } from '../../utils/cardsView';
import { cardKeys, focusCard } from '../../utils/cardKeys';
import { spareCopyIds, stackCollectionRows } from '../../utils/stackTiles';
import { readColumns, sortRows } from '../../utils/collectionTable';
import { compileCollectionFilter } from '../../utils/scryfallSyntax';
import { placeOfCopy, placeText, stackPlaceNote } from '../../utils/finder';
import { getCardDisplayName, hasJapaneseText, translateJapaneseName } from '../../utils/langHelper';
import { useNameDictionaries } from '../../utils/useNameDictionaries';
import { playsetFor } from '../../utils/games';
import { priceText } from '../../utils/formatPrice';
import { formatCount } from '../../utils/translate';
import { totalPrices } from '../../utils/convertPrice';
import { useFx } from '../../utils/useFx';
import { useMediaQuery, usePhone } from '../../utils/useMediaQuery';
import { useMultiSelect } from '../../utils/useMultiSelect';
import { useStableCallback } from '../../utils/useStableCallback';
import { bulkResultText } from '../../utils/bulkResult';
import { exportCopies } from '../../utils/exportCopies';
import { historyUndo, undoFor, undoToast } from '../../utils/undo';
import { isOffline } from '../../utils/offline';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';

const VIEWS = [['gallery', 'pictures', LayoutGrid], ['list', 'list', List], ['table', 'table', Table2]];
const idsOf = (item) => item.member_ids || [item.entry_id];

// The copies the page is on (`scope`), narrowed down and drawn as `view` says
// (utils/useCardsView.js). `source` is their useApi answer, `rows` those of the games shown.
export default function CopyList({
  scope, title, source, whole, rows: everything, view, set, clear, changed, save, places, sets, tags, tagById, reloadTags,
  game, stamp, empty, onPick, extra, onUpdate, showToast, onShowCopy, onProposeTrade, onViewTrade,
}) {
  const { t } = useT();
  const phone = usePhone();
  const { refreshing, refetch, mutate, optimistic } = source;
  const beside = useMediaQuery('(min-width: 820px)');
  const [opened, setOpened] = useState(null); // the tile whose panel is open
  const [filtering, setFiltering] = useState(false);
  const refresh = () => { onUpdate(); refetch(); };

  // ---------------------------------------------------------------- which copies

  const stacks = useMemo(() => stackOptionsOf({ stackCards: view.stackCards, stackByCondition: view.stackByCondition, stackByPrinting: view.stackByPrinting }),
    [view.stackCards, view.stackByCondition, view.stackByPrinting]);
  const placeNames = useMemo(() => new Map(places.map(l => [l.id, l.name])), [places]);
  const placeTypes = useMemo(() => new Map(places.map(l => [l.id, l.type])), [places]);
  const all = useMemo(() => describeCopies(everything, { stacks, tagById, placeNames }), [everything, stacks, tagById, placeNames]);
  const { kind, id } = scope;
  const here = useMemo(() => inScope(all, { kind, id }), [all, kind, id]);

  // The collection's search syntax (cond:lp, is:trade, tag:"Trade box") works in every
  // game, answered from the loaded rows; null for plain words.
  const syntax = useMemo(() => compileCollectionFilter(view.searchFilter), [view.searchFilter]);
  // Japanese words are matched through the English name the dictionaries map them to.
  const namesReady = useNameDictionaries(hasJapaneseText(view.searchFilter));
  const rows = useMemo(
    () => sortCopies(filterCopies(here, view, { all, syntax, english: namesReady ? translateJapaneseName : undefined }), view.sortBy, sets),
    [here, all, view, syntax, namesReady, sets]
  );
  // A tile stands for all the copies in its stack.
  const stacked = useMemo(() => (view.stackCards ? stackCollectionRows(rows, stacks) : rows), [rows, view.stackCards, stacks]);
  const tiles = useMemo(() => (view.viewMode === 'table' && view.tableSort ? sortRows(stacked, view.tableSort) : stacked), [stacked, view.viewMode, view.tableSort]);

  // Added up per currency and converted into the one shown; a euro and a dollar are never
  // added as they stand.
  const { fx, currency } = useFx();
  const total = useMemo(
    () => totalPrices(rows.map(item => ({ amount: (item.price_trend || 0) * (item.quantity || 1), currency: item.price_currency })), currency, fx),
    [rows, currency, fx]
  );
  const worth = total.total != null ? priceText(total.total, total.currency) : total.subtotals.map(x => priceText(x.amount, x.currency)).join(' + ');
  const converted = total.converted
    ? `${t('fx.convertedTotal', { currency: total.currency, date: total.date })} · ${t('fx.subtotals', { list: total.subtotals.map(x => priceText(x.amount, x.currency)).join(' · ') })}`
    : undefined;
  const on = filtersOn(view);
  const count = copiesIn(rows);

  // ---------------------------------------------------------------- choosing several

  const membersRef = useRef(new Map());
  membersRef.current = useMemo(() => new Map(tiles.map(item => [item.entry_id, idsOf(item)])), [tiles]);
  const membersOf = useCallback((entryId) => membersRef.current.get(entryId) || [entryId], []);
  const picks = useMultiSelect({
    showToast,
    membersOf,
    onChanged: ({ ids, action }) => {
      // Gone from the page at once; the refetch onUpdate triggers confirms it.
      if (action === 'delete') { const gone = new Set(ids); mutate(list => (list || []).filter(r => !gone.has(r.entry_id))); }
      onUpdate();
    },
  });
  const filing = places.length > 0 && kind !== 'unsorted';
  const { selectMode, setSelectMode, selectedIds, setSelectedIds, toggleMany, exitSelectMode, pressHandlers, longPressFired } = picks;
  const spares = useMemo(() => {
    if (!selectMode) return [];
    const spare = spareCopyIds(all, playsetFor);
    return rows.filter(item => spare.has(item.entry_id));
  }, [selectMode, all, rows]);
  const pickToo = (list) => setSelectedIds(prev => new Set([...prev, ...list.map(item => item.entry_id)]));

  // ---------------------------------------------------------------- one copy, or one stack

  // The last copy taken off a row: it, or (a stacked row) one or all of them, asked
  // rather than guessed. Off the page at once, and put back if the server refuses.
  const remove = async (item, name) => {
    const members = idsOf(item);
    let ids = [item.entry_id];
    if (members.length > 1) {
      const every = window.confirm(t('stack.confirmDeleteAll', { count: members.length, name }));
      if (!every && !window.confirm(t('collection.confirmDeleteCard', { name }))) return false;
      if (every) ids = members;
    } else if (!window.confirm(t('collection.confirmDeleteCard', { name }))) {
      return false;
    }
    try {
      let data = {};
      const gone = new Set(ids);
      await optimistic(
        list => (list || []).filter(r => !gone.has(r.entry_id)),
        async () => {
          ({ data } = ids.length > 1
            ? await sendJson('/api/collection/bulk', 'POST', { entry_ids: ids, action: 'delete' })
            : await sendJson(`/api/collection/${ids[0]}`, 'DELETE'));
        }
      );
      showToast(ids.length > 1 ? t('stack.deletedAll', { count: ids.length, name }) : t('collection.cardRemoved', { name }),
        undoToast(data?.trash_batch && { kind: 'trash', batch: data.trash_batch }, { showToast, t, onDone: refresh }));
      onUpdate();
      return ids.length === members.length;
    } catch (err) {
      console.error(err);
      showToast(t(err.status ? 'collection.errDelete' : 'common.errBackend'));
      return false;
    }
  };

  // The panel reads the copies in full; without a connection it has these.
  const open = (item) => setOpened(isOffline() ? { ...item, copies: idsOf(item).map(x => rowById.get(x)).filter(Boolean) } : item);
  // Before and after it, in the order they are in here. Changed so that it is in another
  // stack now, or not on this page any more, the first of its copies says where it was.
  const openAt = opened ? tiles.findIndex(item => idsOf(item).some(x => idsOf(opened).includes(x))) : -1;
  const openId = openAt < 0 ? null : tiles[openAt].entry_id;
  const gridRef = useRef(null);
  const close = () => {
    const tile = document.querySelector('.cards-page .is-open');
    setOpened(null);
    if (beside) (tile?.matches('[tabindex]') ? tile : tile?.querySelector('[tabindex="0"]'))?.focus({ preventScroll: true });
  };
  const turn = (by) => {
    const to = openAt + by;
    if (openAt < 0 || !tiles[to]) return;
    open(tiles[to]);
    // Beside the page its tile should be on screen too.
    if (beside) requestAnimationFrame(() => {
      const box = document.querySelector('.cards-page .is-open')?.getBoundingClientRect();
      if (!box || box.top < 120 || box.bottom > window.innerHeight) gridRef.current?.scrollToIndex(to);
    });
  };

  // Changed in the table: every copy the row stands for.
  const editRow = useStableCallback(async (item, changes) => {
    try {
      const { data } = await sendJson('/api/collection/edit', 'POST', { entry_ids: idsOf(item), changes });
      const skipped = Object.entries(data.skipped || {}).map(([reason, n]) => t(`bulkEdit.skipped.${reason}`, { count: n })).join(' ');
      showToast(`${t('bulkEdit.done', { count: data.affected || 0 })}${skipped ? ` ${skipped}` : ''}`, undoToast(historyUndo(data), { showToast, t, onDone: refresh }));
      refresh();
    } catch (err) {
      console.error(err);
      showToast(apiErrorText(t, err.body, 'bulkEdit.errApply'));
    }
  });
  const setRowQuantity = useStableCallback(async (item, quantity) => {
    try {
      // A new copy is made from the one that looks like most of the stack.
      const target = item.stack?.dominantId || item.entry_id;
      const { data } = await sendJson(`/api/collection/${target}`, 'PUT', { quantity, stack_entry_ids: idsOf(item) });
      const undo = data.trash_batch ? { kind: 'trash', batch: data.trash_batch } : historyUndo({ history_batch: data.added_batch });
      showToast(t(data.unplaced_copies ? 'stack.addedOneUnsorted' : 'inspector.entryUpdated'), undoToast(undo, { showToast, t, onDone: refresh }));
      refresh();
    } catch (err) {
      console.error(err);
      showToast(apiErrorText(t, err.body, 'inspector.errUpdateGeneric'));
    }
  });

  // Put somewhere else in the table, likewise.
  const moveRow = useStableCallback(async (item, place) => {
    try {
      const { data } = await sendJson('/api/collection/bulk', 'POST', { entry_ids: idsOf(item), action: 'move', value: place });
      showToast(bulkResultText(t, 'move', place, data), undoToast(undoFor('move', place, data), { showToast, t, onDone: refresh }));
      refresh();
    } catch (err) {
      console.error(err);
      showToast(apiErrorText(t, err.body, 'bulk.errAction'));
    }
  });

  // One identity each, so that a message, the filters opening or another tile chosen
  // re-renders no tile it does not change.
  const setCount = useStableCallback((item, quantity) => {
    if (quantity > 0) setRowQuantity(item, quantity);
    else remove(item, getCardDisplayName(item.name, item.language, item.printed_name));
  });
  // Where a row is, or the first of its copies: the container, then on a second line where
  // in it, how many other places there are, and how many copies are not put away.
  const rowById = useMemo(() => new Map(rows.map(item => [item.entry_id, item])), [rows]);
  const placeOf = useCallback((item) => {
    const at = idsOf(item).map(x => rowById.get(x)).filter(Boolean);
    const placed = at.filter(row => row.location_id != null);
    if (!placed.length) return placeText(t, null);
    const [first] = placed;
    const text = placeText(t, placeOfCopy({ ...first, location_type: placeTypes.get(first.location_id) })).replace(`${first.location_name}, `, `${first.location_name}\n`);
    const spots = new Set(placed.map(row => `${row.location_id}/${row.compartment_idx}/${row.position}`)).size;
    return stackPlaceNote(t, text, spots, at.length - placed.length);
  }, [rowById, placeTypes, t]);
  // A tap that ended a long press armed the selection and does nothing more.
  const activate = useStableCallback((item, event) => {
    if (longPressFired.current) { longPressFired.current = false; return; }
    if (selectMode) toggleMany(idsOf(item), tiles.map(idsOf), event?.shiftKey);
    else open(item);
  });
  // A box ticked in the table begins a selection, or adds to it.
  const pick = useStableCallback((item, event) => {
    if (!selectMode) { setFiltering(false); setOpened(null); setSelectMode(true); }
    toggleMany(idsOf(item), tiles.map(idsOf), event?.shiftKey);
  });
  // Counted by key, a card can move (the newest first) and be drawn anew: the focus goes along.
  const followed = useRef(null);
  useEffect(() => {
    if (followed.current == null || document.activeElement !== document.body) return;
    const to = tiles.findIndex(item => idsOf(item).includes(followed.current));
    followed.current = null;
    if (to < 0) return;
    if (!document.querySelector(`.cards-page [data-card="${tiles[to].entry_id}"]`)) gridRef.current?.scrollToIndex(to);
    focusCard(tiles[to].entry_id);
  }, [tiles]);
  const countBy = (item, by) => {
    if (selectMode) { step(item, by); return; }
    if (item.grader && item.grader !== 'Raw') return; // a slab is one copy
    followed.current = item.entry_id;
    setCount(item, item.quantity + by);
  };
  const byKey = (e) => {
    if (opened) return; // the panel has the arrows
    const of = (act) => (id) => { const item = tiles.find(one => String(one.entry_id) === id); if (item) act(item); };
    cardKeys(e, {
      choose: of(pick),
      more: of(item => countBy(item, 1)),
      fewer: of(item => countBy(item, -1)),
      trash: of((item) => {
        if (selectMode) { if (selectedIds.size) picks.runBulk('delete', null, t('bulk.confirmDelete', { count: selectedIds.size })); return; }
        const at = tiles.indexOf(item);
        const next = tiles[at + 1] || tiles[at - 1];
        remove(item, getCardDisplayName(item.name, item.language, item.printed_name)).then((gone) => { if (gone && next) focusCard(next.entry_id); });
      }),
    });
  };
  // −/+ on a chosen stack: one copy fewer, or one more.
  const step = useStableCallback((item, delta) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      const one = delta > 0 ? idsOf(item).find(x => !next.has(x)) : [...idsOf(item)].reverse().find(x => next.has(x));
      if (one != null && delta > 0) next.add(one);
      else if (one != null) next.delete(one);
      return next;
    });
  });

  const chosenOf = (item) => idsOf(item).reduce((n, x) => n + (selectedIds.has(x) ? 1 : 0), 0);
  const renderTile = useCallback((item) => (
    <CollectionTile key={item.entry_id} item={item} open={item.entry_id === openId} selectedCount={chosenOf(item)} selectMode={selectMode} filing={filing} onActivate={activate} onStep={step} pressHandlers={pressHandlers} t={t} />
  // eslint-disable-next-line react-hooks/exhaustive-deps -- chosenOf reads selectedIds, listed
  ), [selectedIds, selectMode, filing, activate, step, pressHandlers, openId, t]);
  const renderRow = useCallback((item) => (
    <CollectionRow key={item.entry_id} item={item} open={item.entry_id === openId} selectedCount={chosenOf(item)} place={placeOf(item)} selectMode={selectMode} onActivate={activate} onQuantity={setCount} pressHandlers={pressHandlers} t={t} />
  // eslint-disable-next-line react-hooks/exhaustive-deps -- chosenOf reads selectedIds, listed
  ), [selectedIds, selectMode, activate, setCount, placeOf, pressHandlers, openId, t]);

  // A heading pressed: up, then down, then back to the order above.
  const sortTable = (key) => set({ tableSort: view.tableSort?.key !== key ? { key, dir: 'asc' } : view.tableSort.dir === 'asc' ? { key, dir: 'desc' } : null });

  // ---------------------------------------------------------------- the page

  const loading = !source.data && !source.error;
  if (!loading && !everything.length) return <>{onPick && <CardsHead title={title} onPick={onPick} />}{empty}</>;

  const sort = (
    <label className="find-sort cards-sort">
      <ArrowUpDown size={16} aria-hidden="true" />
      <select value={view.sortBy} onChange={(e) => set({ sortBy: e.target.value, tableSort: null })} aria-label={t('find.sort')}>
        {SORT_KEYS.map(key => <option key={key} value={key}>{t(`collection.sort.${key}`)}</option>)}
      </select>
    </label>
  );
  const look = (
    <div className="find-views" role="group" aria-label={t('find.view')}>
      {VIEWS.map(([value, name, Icon]) => (
        <button key={value} type="button" className="finder-tool" aria-pressed={view.viewMode === value} onClick={() => set({ viewMode: value })} aria-label={t(`find.views.${name}`)} title={t(`find.views.${name}`)}><Icon size={18} aria-hidden="true" /></button>
      ))}
    </div>
  );
  const choose = (
    <button type="button" className="finder-chip" title={t('collection.selectHint')} onClick={() => { setFiltering(false); setOpened(null); setSelectMode(true); }}>
      <MousePointerClick size={16} aria-hidden="true" /> {t('collection.select')}
    </button>
  );
  const filter = (
    <button type="button" className="finder-chip" aria-pressed={on > 0 || (filtering && !phone)} aria-expanded={filtering} onClick={() => setFiltering(!filtering)}>
      <ListFilter size={16} aria-hidden="true" /> {t('cards.filter')}{on > 0 && <b>{formatCount(on)}</b>}
    </button>
  );
  const asks = (on > 0 || changed) && (
    <div className="cards-asked">
      {on > 0 && <button type="button" className="finder-link" onClick={clear}>{t('collection.clearFilters')}</button>}
      {save}
    </div>
  );
  const filters = <CopyFilters view={view} set={set} rows={all} places={places} tags={tags} game={game} syntax={syntax} />;
  const about = !loading && here.length > 0 && (
    <span title={converted}>
      {on > 0
        ? t(phone ? 'cards.someOfShort' : 'cards.someOf', { count: copiesIn(here), some: formatCount(count), price: worth })
        : t(phone ? 'cards.countShort' : 'cards.count', { count, price: worth })}
      {refreshing && !whole ? ` · ${t('collection.loadingMore')}` : ''}
    </span>
  );

  return (
    <div className={`cards-split${opened && beside ? ' has-panel' : ''}`}>
      <div>
      {selectMode ? (
        <SelectHead count={selectedIds.size} total={rows.length} of={here.length} onAll={() => pickToo(rows)} onDone={exitSelectMode}>
          {filter}
          {spares.length > 0 && <button type="button" className="finder-link" title={t('collection.sparesOnlyHint')} onClick={() => pickToo(spares)}>{t('bulk.selectSpares')}</button>}
        </SelectHead>
      ) : (
        <CardsHead title={title} about={about} onPick={onPick}>
          {!(phone && kind === 'unsorted') && extra}
          {filter}
          {sort}
          {!phone && look}
          {!phone && choose}
        </CardsHead>
      )}

      {phone && kind === 'unsorted' && extra && <div className="cards-below">{extra}</div>}
      {!filtering && asks}
      {syntax?.error && !filtering && <p role="alert" className="cards-bad">{t('cards.badSearch')}</p>}
      {filtering && !phone && (
        <section className="glass-panel cards-filter-panel" aria-label={t('cards.filter')}>
          {filters}
          {asks}
        </section>
      )}
      {filtering && phone && (
        <Modal onClose={() => setFiltering(false)} label={t('cards.filter')} overlayClassName="modal-overlay modal-overlay--sheet" className="add-sheet find-sheet">
          <div className="add-sheet-head">
            <h2>{t('cards.filter')}</h2>
            <button type="button" className="finder-tool" onClick={() => setFiltering(false)} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
          </div>
          <div className="find-sheet-body">
            <div className="find-tools">{look}{!selectMode && choose}</div>
            {filters}
            {asks}
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setFiltering(false)}>{t('cards.showN', { count })}</button>
        </Modal>
      )}

      {selectMode && (
        <CopyBar picks={picks} rows={all} places={places} game={game} stamp={stamp} showToast={showToast} onChanged={() => { refresh(); reloadTags(); }} />
      )}

      <div onKeyDownCapture={byKey}>
      {loading ? <div key="wait" className="spinner" /> : tiles.length === 0 ? (
        <div className="cards-none">
          {on > 0 ? (
            <><p>{t('cards.noneFit')}</p><button type="button" className="btn btn-secondary" onClick={clear}>{t('collection.clearFilters')}</button></>
          ) : <p>{t(`cards.none.${kind}`)}</p>}
        </div>
      ) : view.viewMode === 'gallery' ? (
        <VirtualGrid ref={gridRef} items={tiles} renderItem={renderTile} className="card-grid" />
      ) : view.viewMode === 'table' ? (
        <CollectionTable
          gridRef={gridRef} rows={tiles} places={places} placeOf={placeOf} openId={openId} columns={view.columns} onColumns={(next) => set({ columns: readColumns(next) })} sort={view.tableSort} onSort={sortTable}
          selectMode={selectMode} selectedIds={selectedIds} onActivate={activate} onPick={pick}
          onPickAll={(all) => { if (!all) { exitSelectMode(); return; } if (!selectMode) { setFiltering(false); setOpened(null); setSelectMode(true); } pickToo(rows); }}
          onEdit={editRow} onMove={moveRow} onQuantity={setRowQuantity} onExport={() => exportCopies(rows.map(item => item.entry_id), { showToast, t })}
          pressHandlers={pressHandlers} tagById={tagById}
        />
      ) : (
        <div className="glass-panel cards-table copy-table">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('collection.colCard')}</th>
                <th scope="col" className="copy-wide">{t('cards.colKind')}</th>
                <th scope="col" className="copy-wide">{t('cards.colPlace')}</th>
                <th scope="col" className="cards-num">{t('cards.colEach')}</th>
                <th scope="col" className="cards-num">{t('trash.colCopies')}</th>
              </tr>
            </thead>
            <VirtualGrid ref={gridRef} items={tiles} renderItem={renderRow} as="tbody" spacer="rows" spacerColSpan={phone ? 3 : 5} />
          </table>
        </div>
      )}
      </div>

      </div>
      {opened && (
        <CardPanel
          card={opened} beside={beside} steps={{ back: openAt > 0, on: openAt >= 0 && openAt < tiles.length - 1 }} onStep={turn}
          onClose={close} onChanged={refresh} showToast={showToast}
          onViewStorage={(card) => { setOpened(null); onShowCopy(card); }} onProposeTrade={onProposeTrade} onViewTrade={onViewTrade}
        />
      )}
    </div>
  );
}
