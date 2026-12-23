import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Pencil, PackageOpen, Trash2, X, MoreHorizontal } from 'lucide-react';
import MenuButton from '../MenuButton';
import Modal from '../Modal';
import TagManager from '../TagManager';
import CardsHead from './CardsHead';
import CardsSide from './CardsSide';
import CopyList from './CopyList';
import EmptyCards from './EmptyCards';
import ListPage, { WishlistStartHint } from './ListPage';
import NewList from './NewList';
import SaveView from './SaveView';
import TrashList from './TrashList';
import { copiesIn, describeCopies, filterCopies, inScope, parseScope, readView, showsCopies, stackOptionsOf, viewToSave } from '../../utils/cardsView';
import { useCardsView } from '../../utils/useCardsView';
import { loadCollectionPages } from '../../utils/collectionPages';
import { setTabParam, useTabParam } from '../../utils/router';
import { useCurrentGame, useIsShown } from '../../utils/currentGame';
import { LEGACY_GAME } from '../../utils/games';
import { shownSummary } from '../../utils/listText';
import { sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { useApi } from '../../utils/useApi';
import { useMediaQuery } from '../../utils/useMediaQuery';
import { useShownTrigger } from '../../utils/useShownTrigger';
import { useStableCallback } from '../../utils/useStableCallback';
import { trashCount, trashUndo, undoToast } from '../../utils/undo';
import { useTags } from '../../utils/useTags';
import { useT } from '../../utils/i18n';

const COPIES = '/api/collection?list_type=collection&fields=grid';
const NONE = [];

// How many copies each page of the left column holds. A saved view's are counted by its
// own filters, over every copy.
function useCounts(rows, whole, { tags, views, tagById, placeNames }) {
  const later = useDeferredValue(whole ? rows : null);
  return useMemo(() => {
    if (!later) return {};
    const of = (kind, id) => copiesIn(inScope(later, { kind, id }));
    const described = new Map();
    const byView = views.map(({ id, config }) => {
      const view = readView(config);
      const stacks = stackOptionsOf(view);
      const key = JSON.stringify(stacks);
      if (!described.has(key)) described.set(key, describeCopies(later, { stacks, tagById, placeNames }));
      return [id, copiesIn(filterCopies(described.get(key), view))];
    });
    return {
      all: copiesIn(later), unsorted: of('unsorted'), trade: of('trade'), favorites: of('favorites'),
      tags: new Map(tags.map(tag => [tag.id, of('tag', tag.id)])), views: new Map(byView),
    };
  }, [later, tags, views, tagById, placeNames]);
}

// Rename a saved view, or delete it.
function ViewMenu({ own, onSaved, onGone, onBack, showToast }) {
  const { t } = useT();
  const run = async (fn) => { try { await fn(); } catch (err) { showToast(failureText(t, err, 'views.errSave'), { error: true }); } };
  const rename = () => {
    const name = window.prompt(t('views.namePlaceholder'), own.name)?.trim();
    if (name && name !== own.name) run(async () => { await sendJson(`/api/views/${own.id}`, 'PUT', { name }); onSaved(own.id); });
  };
  const remove = () => {
    run(async () => {
      const { data } = await sendJson(`/api/views/${own.id}`, 'DELETE');
      showToast(t('toast.deleted', { name: own.name }), undoToast(trashUndo(data), { showToast, t, onDone: () => onBack(own.id) }));
      onGone();
    });
  };
  return (
    <MenuButton label={t('views.menu')} buttonClassName="finder-tool" groups={[{ items: [
      { key: 'rename', label: t('views.rename'), Icon: Pencil, onSelect: rename },
      { key: 'delete', label: t('views.remove'), Icon: Trash2, onSelect: remove, danger: true },
    ] }]}><MoreHorizontal size={18} aria-hidden="true" /></MenuButton>
  );
}

// Cards: everything someone has, wants or has deleted, one page with what there is on its
// left. What is open is in the address (/cards/tags/3, utils/cardsView.js parseScope).
function CardsPage({ active = true, ask = null, onAsked, statsTrigger, onUpdate, showToast, nav, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  // statsTrigger as this tab should see it: held while another tab is showing, so an add
  // elsewhere does not refetch 20,000 rows nobody is looking at.
  const stamp = useShownTrigger(statsTrigger, active);
  const at = useTabParam('collection');
  const scope = useMemo(() => parseScope(at), [at]);
  const { kind, id } = scope;
  const copies = showsCopies(scope);
  const go = useCallback((to, options) => setTabParam('collection', to, options), []);
  const wide = useMediaQuery('(min-width: 1000px)');
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState(null); // 'list' or 'tags'

  // ---------------------------------------------------------------- what there is

  // Opened on a list, or on the trash, that comes first and the copies after it.
  const [ready, setReady] = useState(copies);
  if (copies && !ready) setReady(true);
  useEffect(() => {
    if (ready || !active) return undefined;
    const timer = setTimeout(() => setReady(true), 800);
    return () => clearTimeout(timer);
  }, [ready, active]);
  const source = useApi(COPIES, ({ signal, hasData, push }) => loadCollectionPages(COPIES, { signal, push: hasData ? null : push }), { enabled: ready, deps: [stamp] });
  // The first cards show at once, but nothing is counted until all are in.
  const [whole, setWhole] = useState(false);
  if (!whole && source.data && !source.refreshing && !source.loading) setWhole(true);

  const game = useCurrentGame();
  const isShown = useIsShown();
  const rows = useMemo(() => (source.data || NONE).filter(item => isShown(item.game || LEGACY_GAME)), [source.data, isShown]);
  const { data: locationsData } = useApi('/api/locations', null, { deps: [stamp] });
  const places = Array.isArray(locationsData) ? locationsData : NONE;
  const { data: setsData } = useApi('/api/sets', null, { deps: [stamp] });
  const sets = Array.isArray(setsData) ? setsData : NONE;
  const { tags, byId: tagById, loaded: tagsRead, create: createTag, reload: reloadTags } = useTags({ deps: [stamp] });
  const { data: viewsData, refetch: loadViews } = useApi('/api/views', null, { deps: [stamp] });
  const saved = viewsData && (Array.isArray(viewsData.views) ? viewsData.views : NONE);
  const views = saved || NONE;
  const { data: listsData, refetch: loadLists } = useApi('/api/lists', null, { enabled: active, deps: [stamp] });
  const lists = useMemo(() => (Array.isArray(listsData) ? listsData : NONE).filter(l => !l.game || isShown(l.game)).map(l => ({ ...l, summary: shownSummary(l, isShown) })), [listsData, isShown]);
  const wishlist = lists.find(l => l.is_default);
  const trash = useApi('/api/collection/trash', null, { enabled: active, deps: [stamp] });

  const placeNames = useMemo(() => new Map(places.map(l => [l.id, l.name])), [places]);
  const counts = {
    ...useCounts(rows, whole, { tags, views, tagById, placeNames }),
    wishlist: wishlist?.summary.wanted ?? (listsData ? 0 : null),
    trash: trashCount(trash.data),
  };

  useEffect(() => {
    if (!source.error) return;
    console.error(source.error);
    showToast(t('collection.errLoad'), { error: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- said once per failure
  }, [source.error]);

  // ---------------------------------------------------------------- what is open

  const { view, set, clear, changed } = useCardsView(scope, saved, ask);
  // Taken once: a page drawn anew, after the game was switched, does not ask it again.
  useEffect(() => { if (ask) onAsked(); }, [ask, onAsked]);
  const own = kind === 'view' ? saved?.find(v => v.id === id) : null;
  const tag = kind === 'tag' ? tagById.get(id) : null;
  // One deleted since: here, on another device, or by an old link.
  const gone = (kind === 'view' && !!saved && !own) || (kind === 'tag' && tagsRead && !tag);
  useEffect(() => { if (active && gone) go(null, { replace: true }); }, [active, gone, go]);

  // The wishlist has an address of its own, whichever way it was opened.
  const openList = kind === 'wishlist' ? wishlist?.id : kind === 'list' ? id : null;
  const isWishlist = kind === 'wishlist' || (kind === 'list' && wishlist?.id === id);

  useEffect(() => { if (active) window.scrollTo(0, 0); }, [active, at]);

  const refresh = useStableCallback(() => { onUpdate(); source.refetch(); trash.refetch(); loadLists(); });
  const onPick = wide ? undefined : () => setSheet(true);
  const side = (
    <CardsSide
      at={isWishlist ? 'wishlist' : at} counts={counts} lists={lists.filter(l => !l.is_default)} tags={tags} views={views}
      onOpen={(to) => { setSheet(false); go(to); }} onNewList={() => { setSheet(false); setDialog('list'); }} onTags={() => { setSheet(false); setDialog('tags'); }}
    />
  );

  const other = useMemo(() => {
    if (!game || rows.length || !source.data) return null;
    const byGame = new Map();
    for (const item of source.data) byGame.set(item.game || LEGACY_GAME, (byGame.get(item.game || LEGACY_GAME) || 0) + (item.quantity || 1));
    const [most] = [...byGame].sort((a, b) => b[1] - a[1]);
    return most ? { game: most[0], n: most[1] } : null;
  }, [game, rows, source.data]);

  const onViewSaved = async (viewId) => { await loadViews(); go(`views/${viewId}`); };
  const extra = kind === 'unsorted' && rows.some(item => !item.location_id)
    ? <button type="button" className="finder-chip" onClick={() => nav.openPlace('unsorted')}><PackageOpen size={16} aria-hidden="true" /> {t('cards.putAway')}</button>
    : own ? <ViewMenu own={own} showToast={showToast} onSaved={() => loadViews()} onGone={async () => { go(null, { replace: true }); await loadViews(); }} onBack={async (id) => { await loadViews(); go(`views/${id}`); }} /> : null;

  let page;
  if (kind === 'trash') {
    page = <TrashList source={trash} onPick={onPick} onChanged={refresh} showToast={showToast} />;
  } else if (!copies) {
    page = openList ? (
      <ListPage key={openList} listId={openList} active={active} statsTrigger={stamp} showToast={showToast} onUpdate={onUpdate} onPick={onPick} onChanged={loadLists}
        onGone={() => go(null, { replace: true })} onDeleted={(back) => { go(back ? `lists/${back}` : null, { replace: !back }); loadLists(); }} />
    ) : (
      <>
        <CardsHead title={t('collection.wishlist')} onPick={onPick} />
        {listsData ? <WishlistStartHint /> : <div className="spinner" />}
      </>
    );
  } else if (gone || (kind === 'view' && !own)) {
    page = <div className="spinner" />;
  } else {
    page = (
      <CopyList
        key={at || 'all'} scope={scope} title={own?.name ?? (kind === 'tag' ? tag?.name : t(`cards.${kind}`))} source={source} whole={whole} rows={rows}
        view={view} set={set} clear={clear} save={<SaveView view={viewToSave(view, scope)} own={changed ? own : null} onSaved={onViewSaved} showToast={showToast} />} changed={changed}
        places={places} sets={sets} tags={tags} tagById={tagById} reloadTags={reloadTags} game={game} stamp={stamp}
        empty={<EmptyCards game={game} other={other} nav={nav} />} onPick={onPick} extra={extra}
        onUpdate={onUpdate} showToast={showToast} onShowCopy={nav.showCopy} onProposeTrade={onProposeTrade} onViewTrade={onViewTrade}
      />
    );
  }

  return (
    <div className="cards-page">
      {wide && <nav className="find-side cards-side" aria-label={t('cards.show')}>{side}</nav>}
      <section className="find-main">{page}</section>
      {sheet && !wide && (
        <Modal onClose={() => setSheet(false)} label={t('cards.show')} overlayClassName="modal-overlay modal-overlay--sheet" className="add-sheet find-sheet">
          <div className="add-sheet-head">
            <h2>{t('cards.show')}</h2>
            <button type="button" className="finder-tool" onClick={() => setSheet(false)} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
          </div>
          <div className="find-sheet-body cards-side">{side}</div>
        </Modal>
      )}
      {dialog === 'list' && <NewList showToast={showToast} onClose={() => setDialog(null)} onMade={(list) => { setDialog(null); loadLists(); go(`lists/${list.id}`); }} />}
      {dialog === 'tags' && <TagManager tags={tags} onCreate={createTag} showToast={showToast} onChanged={() => { reloadTags(); source.refetch(); }} onClose={() => setDialog(null)} />}
    </div>
  );
}

// Memoized: App re-renders on every toast, and its props here are stable.
export default memo(CardsPage);
