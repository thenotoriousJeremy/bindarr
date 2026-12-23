import { Suspense, useState } from 'react';
import { ArrowLeft, ArrowUpDown, Copy, CopyPlus, Ellipsis, ExternalLink, Heart, ListChecks, RefreshCw } from 'lucide-react';
import MenuButton from '../MenuButton';
import SelectionBar, { SelectHead } from '../SelectionBar';
import { useListAction } from '../useListAction';
import SetTile from './SetTile';
import { useOneSet } from './useOneSet';
import { gameInfo } from '../../utils/games';
import { failureText } from '../../utils/apiError';
import { currencyTotals, listAsText } from '../../utils/listText';
import { priceText } from '../../utils/formatPrice';
import { lazyWithReload } from '../../utils/lazyWithReload';
import { navigateUp } from '../../utils/router';
import { SORTS, filterCards, isComplete, purchaseList, sortCards } from '../../utils/setCompletion';
import { codeOf, seriesOf } from '../../utils/setList';
import { buildMassEntry, massEntryPage } from '../../utils/tcgMassEntryUrl';
import { formatCount } from '../../utils/translate';
import { usePhone } from '../../utils/useMediaQuery';
import { useMissingValue } from '../../utils/useMissingValue';
import { useShownTrigger } from '../../utils/useShownTrigger';
import { useStableCallback } from '../../utils/useStableCallback';
import { cardKeys } from '../../utils/cardKeys';
import { useT } from '../../utils/i18n';
import { useWishlist } from '../../utils/useWishlist';

// The card's pop-up is large, and only needed once a card is pressed.
const OpenedCard = lazyWithReload(() => import('../finder/OpenedCard'));

const SHOW = ['all', 'owned', 'missing'];

// "September 2023", from the providers' 2023/09/22 or 2023-09-22.
function monthOf(date, locale) {
  const [y, m] = String(date || '').split(/[/-]/).map(Number);
  if (!y || !m) return y ? String(y) : '';
  return new Date(y, m - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
}

// Every card in one set, owned or not: a checklist to tick off a pile of cards against,
// and what is missing, to want or to buy. `show` is what it starts on.
export default function SetView({ active, game, set, lang, show: start, statsTrigger, nav, onUpdate, showToast, onProposeTrade, onViewTrade }) {
  const { t, locale } = useT();
  const phone = usePhone();
  const wishlist = useWishlist();
  const missingValue = useMissingValue();
  const [show, setShow] = useState(start);
  const [sort, setSort] = useState('number');
  const [everyFinish, setEveryFinish] = useState(false);
  const [selected, setSelected] = useState(null); // a Set of card ids while selecting
  const [opened, setOpened] = useState(null);
  const one = useOneSet({ game, set, lang, active, trigger: useShownTrigger(statsTrigger, active), onUpdate, showToast });
  const { data, error, adding } = one;
  const list = useListAction({ game: data?.game, ids: [...(selected || [])], showToast, onDone: () => setSelected(null) });

  const open = useStableCallback((card) => {
    if (selected) {
      setSelected(prev => {
        const next = new Set(prev);
        if (!next.delete(card.id)) next.add(card.id);
        return next;
      });
    } else setOpened(card.entry_ids?.length ? { entries: card.entry_ids } : { card: { ...card, price_trend: card.price } });
  });

  const back = <button type="button" className="finder-link sets-back" onClick={() => navigateUp('/sets')}><ArrowLeft size={16} aria-hidden="true" /> {t('nav.sets')}</button>;
  if (!data) {
    return (
      <div className="sets-page">
        {back}
        {error ? (
          <div className="find-empty">
            {one.pending && <div className="spinner" />}
            <p>{failureText(t, error, 'sets.errLoad')}</p>
            {!one.pending && <button type="button" className="btn btn-primary" onClick={() => one.load()}>{t('sets.retry')}</button>}
          </div>
        ) : <div key="wait" className="find-empty"><div className="spinner" /><p>{t('sets.loadingSet')}</p></div>}
      </div>
    );
  }

  const variants = everyFinish && !!data.summary.variants;
  const summary = variants ? data.summary.variants : data.summary.cards;
  const shown = sortCards(filterCards(data.cards, { show, variants }), sort);
  const missing = data.cards.filter(card => !isComplete(card, variants));
  const counts = { all: data.cards.length, owned: data.cards.length - missing.length, missing: missing.length };
  const about = missingValue(summary);
  const finish = summary.missing === 0 ? t('sets.complete')
    : about ? `${t('sets.toFinish', { value: about })}${summary.unpriced_missing ? `, ${t('sets.unpriced', { count: summary.unpriced_missing })}` : ''}` : t('sets.valueUnknown');
  const parts = currencyTotals(summary.missing_value);

  const copy = (text, said, failed) => (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('no clipboard')))
    .then(() => showToast(said)).catch(() => showToast(failed));
  const copyList = () => copy(listAsText(shown.map(card => ({ card, quantity_wanted: 1 }))), t('sets.copied', { count: shown.length }), t('lists.errCopy'));
  const buy = () => {
    const items = purchaseList(data.cards, { variants, setCode: data.set.tcgplayer_set_code || null });
    const { url, text } = buildMassEntry(items, { game: data.game, language: data.lang });
    if (url) { window.open(url, '_blank', 'noopener'); return; }
    // Too long for a link: the list goes on the clipboard and the page opens empty.
    copy(text, t('massEntry.copied'), t('massEntry.copyFailed'));
    window.open(massEntryPage(data.game, data.lang), '_blank', 'noopener');
  };
  const wantAll = async () => {
    const { added, already, failed, error: why } = await wishlist.add(missing.map(card => card.id));
    if (added && failed.length) showToast(t('wishlist.addedSomeFailed', { count: added, failed: failed.length }), { error: true });
    else if (added) showToast(t('wishlist.addedMany', { count: added }));
    else showToast(already ? t('wishlist.alreadyAll') : why || t('wishlist.errUpdate'), { error: !already });
  };
  const addMany = async (mode) => { if (await one.addMany(mode, { selected: selected || new Set(), variants }) && mode === 'selected') setSelected(null); };

  const priced = gameInfo(data.game)?.features?.prices !== false;
  const none = missing.length === 0;
  const buyLabel = t('sets.buyN', { count: summary.missing });
  const outside = [
    { key: 'copy', label: t('sets.copyList'), Icon: Copy, onSelect: copyList, disabled: !shown.length },
    { key: 'want', label: t('sets.wantAll'), Icon: Heart, onSelect: wantAll, disabled: none },
    priced && { key: 'buy', label: buyLabel, Icon: ExternalLink, onSelect: buy, disabled: none },
  ].filter(Boolean);
  const more = [
    { key: 'select', label: t('collection.select'), Icon: ListChecks, onSelect: () => setSelected(new Set()) },
    { key: 'add', label: t('addFlow.addAllMissing'), Icon: CopyPlus, onSelect: () => addMany('missing'), disabled: none || !!adding, title: t(variants ? 'addFlow.addAllMissingPrintingsHint' : 'addFlow.addAllMissingHint') },
    { key: 'reload', label: t('sets.refresh'), Icon: RefreshCw, onSelect: () => one.load({ refresh: true }), disabled: one.loading },
  ];

  return (
    <div className="sets-page set-page">
      {back}
      <div className="cards-head">
        <div className="cards-title">
          <h2>{data.set.name}</h2>
          <p>{[seriesOf({ ...data.set, game: data.game }), monthOf(data.set.release_date, locale)].filter(Boolean).join(', ') || codeOf(data.set.id)}</p>
        </div>
        <div className="cards-tools">
          {!phone && <>
            <button type="button" className="finder-chip" onClick={copyList} disabled={!shown.length} title={t('sets.copyListHint')}><Copy size={16} aria-hidden="true" /> {t('sets.copyList')}</button>
            <button type="button" className="finder-chip" onClick={wantAll} disabled={none} title={t('sets.wantAllHint')}><Heart size={16} aria-hidden="true" /> {t('sets.wantAll')}</button>
            {priced && !none && <button type="button" className="btn btn-primary" onClick={buy} title={t('sets.buyMissing')}><ExternalLink size={16} aria-hidden="true" /> {buyLabel}</button>}
          </>}
          <MenuButton label={t('sets.moreActions')} buttonClassName="finder-tool" groups={phone ? [{ items: outside }, { items: more }] : [{ items: more }]}><Ellipsis size={20} aria-hidden="true" /></MenuButton>
        </div>
      </div>

      <div className="set-progress">
        <b>{t('home.ofSet', { owned: formatCount(summary.owned), total: formatCount(summary.total) })}</b>
        <span className="home-bar" role="img" aria-label={`${summary.percent}%`}><i style={{ width: `${summary.percent}%` }} /></span>
        <span title={parts.length > 1 ? t('fx.subtotals', { list: parts.map(p => priceText(p.amount, p.currency)).join(' · ') }) : undefined}>{(priced || none) && finish}</span>
      </div>
      {/* Home and the list of sets count to the number printed on the cards while a set was
          never opened; this lists every card, so it says where a difference comes from. */}
      {data.set.printed_total > 0 && data.cards.length > data.set.printed_total && <p className="home-note">{t('sets.beyondPrinted', { extra: data.cards.length - data.set.printed_total, printed: data.set.printed_total })}</p>}
      {data.stale && <p className="home-note">{t('sets.stale')}</p>}
      {adding && <p className="home-note" role="status">{t('addFlow.addingProgress', { done: adding.done, total: adding.total })}</p>}

      <div className="set-tools">
        <div role="group" aria-label={t('sets.which')}>
          {SHOW.map(key => <button key={key} type="button" className="finder-chip" aria-pressed={show === key} onClick={() => setShow(key)}>{t(`sets.show.${key}`, { n: formatCount(counts[key]) })}</button>)}
        </div>
        {data.game === 'pokemon' && (
          <label className="set-every" title={t(data.summary.variants ? 'sets.variantsHint' : 'sets.variantsUnavailable')}>
            <input type="checkbox" checked={variants} disabled={!data.summary.variants} onChange={(e) => setEveryFinish(e.target.checked)} /> {t('sets.variants')}
          </label>
        )}
        <label className="find-sort">
          <ArrowUpDown size={16} aria-hidden="true" />
          <select className="select-control" value={sort} onChange={(e) => setSort(e.target.value)} aria-label={t('collection.sortBy')}>
            {SORTS.map(key => <option key={key} value={key}>{t(`sets.by.${key}`)}</option>)}
          </select>
        </label>
      </div>

      {selected && (
        <SelectHead small count={selected.size} total={shown.length} onAll={() => setSelected(new Set(shown.map(c => c.id)))} onDone={() => setSelected(null)}>
          <button type="button" className="finder-link" disabled={none} onClick={() => setSelected(new Set(missing.map(c => c.id)))}>{t('sets.selectMissing')}</button>
        </SelectHead>
      )}
      {selected?.size > 0 && (
        <SelectionBar about={t('pick.cards', { count: selected.size })} onClear={() => setSelected(new Set())} actions={[
          { key: 'add', label: t('find.addPicked'), Icon: CopyPlus, main: true, solid: true, disabled: !!adding, onSelect: () => addMany('selected') },
          list.action,
        ]} />
      )}
      {list.dialog}

      {shown.length === 0 && <p className="find-empty">{t('sets.noCardsShown')}</p>}
      <ul className="set-cards" onKeyDownCapture={(e) => cardKeys(e, selected ? {} : { choose: (id) => setSelected(new Set([id])) })}>
        {shown.map(card => (
          <SetTile key={card.id} card={card} variants={variants} phone={phone} selecting={!!selected} selected={!!selected?.has(card.id)}
            onOpen={open} onAdd={one.addOne} onRemove={one.removeOne} showToast={showToast} />
        ))}
      </ul>

      {opened && (
        <Suspense fallback={null}>
          <OpenedCard what={opened} onClose={() => setOpened(null)} onChanged={onUpdate} showToast={showToast} onShowCopy={nav.showCopy} onProposeTrade={onProposeTrade} onViewTrade={onViewTrade} />
        </Suspense>
      )}
    </div>
  );
}
