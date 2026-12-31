import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeftRight, Award, ChevronLeft, ChevronRight, ExternalLink, FlipHorizontal2, HandCoins, History, Image as ImageIcon, Layers, ListChecks,
  MapPin, Maximize2, MoreHorizontal, Minus, Pencil, Plus, Search, Star, Swords, Tag, Trash2, TrendingDown, TrendingUp, X,
} from 'lucide-react';
import AddCardDialog from '../AddCardDialog';
import CustomCardActions from '../CustomCardActions';
import AddToDeckSelect from '../AddToDeckSelect';
import AddToListSelect from '../AddToListSelect';
import CardImage from '../CardImage';
import CardImageZoom from '../CardImageZoom';
import CopyHistory from '../CopyHistory';
import MenuButton from '../MenuButton';
import Modal from '../Modal';
import Price from '../Price';
import PrintingPicker from '../PrintingPicker';
import SellCopiesDialog from '../SellCopiesDialog';
import { collectionOf } from '../../utils/sharedCollection';
import TagPicker from '../TagPicker';
import WishlistHeart from '../WishlistHeart';
import CardDetails from './CardDetails';
import CardPrices from './CardPrices';
import CardPrintings from './CardPrintings';
import CopyForm from './CopyForm';
import WhichCopies from './WhichCopies';
import { useCopies } from './useCopies';
import { bulkResultText } from '../../utils/bulkResult';
import { apiErrorText } from '../../utils/apiError';
import { COPY_FLAGS, conditionLabel, printingLabel } from '../../utils/cardOptions';
import { pickCopies, reachOf } from '../../utils/copyForm';
import { placeOfCopy, placeText } from '../../utils/finder';
import { gameInfo, gameOfCard } from '../../utils/games';
import { displayName, langLabel, setReference } from '../../utils/languages';
import { pictureOf, shopLinks } from '../../utils/marketplaceLinks';
import { openModals } from '../../utils/modalBehavior';
import { sendJson } from '../../utils/request';
import { marketPrice, resolveCardPrice } from '../../utils/resolveCardPrice';
import { isLandscape } from '../../utils/riftbound';
import { groupCopies } from '../../utils/stackTiles';
import { useApi } from '../../utils/useApi';
import { useCardArtIndex } from '../../utils/cardArt';
import { useCardArt } from '../../utils/useCardArt';
import { useFx } from '../../utils/useFx';
import { usePhone } from '../../utils/useMediaQuery';
import { historyUrl } from '../../utils/valueTimeline';
import { IN_A_FIELD } from '../../utils/useShortcuts';
import { useStableCallback } from '../../utils/useStableCallback';
import { tagChipStyle, useTags } from '../../utils/useTags';
import { useT } from '../../utils/i18n';

const TABS = ['prices', 'printings', 'details'];
const keyOf = (card) => (card.member_ids || [card.entry_id || card.card_id || card.id]).join();

// One card: its picture, the copies you have of it and what can be done with them, its
// prices, printings and details. The same one wherever a card is opened. `card` is a row of
// the collection, a stack of them, or a card you have no copy of. `beside` draws it as part
// of the page, next to the cards; otherwise it lies at the page's edge, and on a phone it
// is a sheet from below. `onStep(±1)` goes to the card before or after, where there is
// one (`steps`: { back, on }).
export default function CardPanel({ card, beside = false, edit = false, start, steps, onStep, onClose, onChanged, showToast, onViewStorage, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  const phone = usePhone();
  const ref = useRef(null);
  const [tab, setTab] = useState(null);
  const name = displayName(card);

  // Beside the page there is no dialog to see to the focus. The page takes it back.
  useEffect(() => {
    if (beside) ref.current?.focus({ preventScroll: true });
  }, [beside]);

  const inside = (
    <div ref={beside ? undefined : ref} className="card-panel-in">
      <div className="card-panel-head">
        {onStep && !phone && (
          <span>
            <button type="button" className="finder-tool" onClick={() => onStep(-1)} disabled={!steps?.back} aria-label={t('panel.previous')} title={t('panel.previous')}><ChevronLeft size={20} aria-hidden="true" /></button>
            <button type="button" className="finder-tool" onClick={() => onStep(1)} disabled={!steps?.on} aria-label={t('panel.next')} title={t('panel.next')}><ChevronRight size={20} aria-hidden="true" /></button>
          </span>
        )}
        {phone && <h2>{name}</h2>}
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      <Body
        key={keyOf(card)} card={card} name={name} phone={phone} frame={ref} beside={beside} edit={edit} start={start} tab={tab} onTab={setTab} onStep={onStep && ((by) => { if (by < 0 ? steps?.back : steps?.on) onStep(by); })}
        onClose={onClose} onChanged={onChanged} showToast={showToast} onViewStorage={onViewStorage} onProposeTrade={onProposeTrade} onViewTrade={onViewTrade}
      />
    </div>
  );
  if (beside) return <aside ref={ref} tabIndex={-1} className="glass-panel card-panel card-panel--beside" aria-label={name}>{inside}</aside>;
  return <Modal onClose={onClose} label={name} overlayClassName="modal-overlay modal-overlay--sheet modal-overlay--edge" className="card-panel">{inside}</Modal>;
}

// What kind of copy a line is: "Holofoil · Near Mint", "PSA 9 · German · Signed".
function kindText(t, copy, game) {
  const slab = copy.grader && copy.grader !== 'Raw';
  return [
    printingLabel(t, copy.printing, game),
    slab ? `${copy.grader} ${copy.grade ?? ''}`.trim() : conditionLabel(t, copy.condition),
    copy.language !== 'English' && langLabel(copy.language),
    ...COPY_FLAGS.filter(flag => Number(copy[flag])).map(flag => t(`copyFlag.${flag}`)),
  ].filter(Boolean).join(' · ');
}

function Body({ card, name, phone, frame, beside, edit, start, tab, onTab, onStep, onClose, onChanged, showToast, onViewStorage, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  const { show } = useFx();
  const copies = useCopies(card, { onChanged, onClose, showToast });
  const { ids, rows, busy } = copies;
  const owned = ids.length > 0;
  // The copies in full once they are read; until then what the page knew of them.
  const full = rows?.length ? rows : null;
  const known = full || (owned ? [card] : []);
  // Of a mixed stack, the kind most of them are.
  const groups = useMemo(() => groupCopies(full), [full]);
  const shown = groups[0]?.sample || card;
  const game = gameOfCard(shown);
  const price = resolveCardPrice(shown, shown.printing);
  const loud = useStableCallback((message, options) => showToast(message, options));

  // One thing open over the panel at a time: { what, ... }.
  const [over, setOver] = useState(edit ? { what: 'form', how: 'all' } : null);
  const [which, setWhich] = useState({ how: 'one', n: 2 });
  const [back, setBack] = useState(false);
  const [tagging, setTagging] = useState(false);
  const [note, setNote] = useState(null);
  const closeOver = () => setOver(null);
  const open = (what, more) => { setWhich({ how: 'one', n: 2 }); setOver({ what, ...more }); };
  const change = (group, more) => { if (full) open('form', { pool: group ? group.ids : ids, ...more }); };

  const flipped = back && !!shown.image_url_back;
  // No id: contributed art is front art, and must not cover the back.
  const face = flipped ? { name: shown.name, game: shown.game, image_url: shown.image_url_back, orientation: shown.orientation } : shown;
  // A custom card's details, its picture too, are its creator's to change.
  const has = (feature) => gameInfo(game)?.features?.[feature] !== false;
  const customId = game === 'custom' ? shown.card_id || shown.id : null;
  const { data: custom } = useApi(customId && `/api/custom-cards/${encodeURIComponent(customId)}`);
  const ownArt = useCardArtIndex().has(shown.card_id || shown.id);
  const art = useCardArt(shown, { showToast, onChanged, mayEdit: !!customId && custom?.id === customId && !!custom.can_edit });
  // In a game nobody prices, the tab is for what was paid and a value set on the copy.
  const priced = has('prices');
  const tabs = TABS.filter(key => key === 'details' || (key === 'prices' ? priced || owned : !customId));

  const press = useStableCallback((e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat && !/^Arrow/.test(e.key)) return;
    // Another tab's page keeps its panel while it is hidden; a dialog over it has the keys.
    if (!frame.current?.offsetParent && beside || openModals.length !== (beside ? 0 : 1)) return;
    if (e.target?.closest?.(`${IN_A_FIELD}, [role="menu"]`)) return;
    const key = e.key.toLowerCase();
    if (key === 'arrowleft' && onStep) onStep(-1);
    else if (key === 'arrowright' && onStep) onStep(1);
    else if (key === 'f') open('zoom');
    else if (key === 'e' && owned) change(null);
    else if (key === 'escape' && beside) onClose();
    else return;
    e.preventDefault();
  });
  useEffect(() => {
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [press]);

  // How it moved lately, by the same answer the prices' chart draws.
  const { data: history } = useApi(priced ? historyUrl(shown.card_id || shown.id) : null);
  const points = history?.insufficientHistory ? [] : history?.data || [];
  const moved = points.length > 1 ? points.at(-1).price - points[0].price : 0;
  // A value set on the copy does not move with the market.
  const movedText = !(shown.market_value > 0) && Math.abs(moved) >= 0.01 && t(moved > 0 ? 'panel.up' : 'panel.down', { amount: show(Math.abs(moved), shown.price_currency).text });

  // What was opened can be one pocket, or the slab apart from the others. Says so.
  const { data: every } = useApi(full ? `/api/collection?card_id=${encodeURIComponent(shown.card_id)}&fields=storage` : null, null, { deps: [ids] });
  // A server that is older than this answers with every card.
  const everyId = (Array.isArray(every) ? every : []).filter(row => row.card_id === shown.card_id).map(row => row.entry_id);
  const total = ids.every(id => everyId.includes(id)) ? everyId.length : ids.length;

  // ---------------------------------------------------------------- marks on the copies

  const favorite = known.length > 0 && known.every(row => Number(row.favorite));
  const forTrade = known.filter(row => Number(row.is_trade));
  const mark = (of, changes, more) => copies.edit(of, changes, { quiet: true, ...more });
  const tradeItems = [
    forTrade.length < ids.length && { key: 'more', label: t(ids.length > 1 ? 'stack.tradeMore' : 'panel.putUp'), Icon: Plus, onSelect: () => mark(known.filter(row => !Number(row.is_trade)).map(row => row.entry_id), { is_trade: true }, { count: 1 }) },
    ids.length > 1 && forTrade.length < ids.length && { key: 'all', label: t('panel.putUpAll', { count: ids.length }), Icon: Layers, onSelect: () => mark(ids, { is_trade: true }) },
    forTrade.length > 0 && { key: 'fewer', label: t(ids.length > 1 ? 'stack.tradeFewer' : 'pick.untrade'), Icon: Minus, onSelect: () => mark(forTrade.map(row => row.entry_id), { is_trade: false }, { count: 1 }) },
    onProposeTrade && { key: 'propose', label: t('friends.trade.ask'), Icon: ArrowLeftRight, onSelect: () => { onProposeTrade(shown); if (!beside) onClose(); } },
  ].filter(Boolean);

  const { tags, byId: tagById, create: createTag } = useTags();
  const tagsOf = (row) => row.tag_ids || [];
  const shared = known.reduce((all, row, i) => (i ? all.filter(id => tagsOf(row).includes(id)) : tagsOf(row)), []);
  const some = [...new Set(known.flatMap(tagsOf))].filter(id => !shared.includes(id));
  const saveTags = (next) => {
    const add = next.filter(id => !shared.includes(id));
    const remove = shared.filter(id => !next.includes(id));
    if (add.length || remove.length) mark(ids, { ...(add.length ? { tags_add: add } : {}), ...(remove.length ? { tags_remove: remove } : {}) });
  };
  const notes = [...new Set((full || []).map(row => row.notes || ''))];
  const saveNote = async (e) => {
    e.preventDefault();
    if (await mark(ids, { notes: { mode: 'replace', text: note.trim() } })) setNote(null);
  };

  const addToDeck = async (deckId) => {
    try {
      const { data } = await sendJson('/api/collection/bulk', 'POST', { entry_ids: ids, action: 'add_to_deck', value: deckId });
      showToast(bulkResultText(t, 'add_to_deck', deckId, data));
    } catch (err) {
      console.error(err);
      showToast(apiErrorText(t, err.body, 'inspector.errAddDeck'), { error: true });
    }
  };

  // ---------------------------------------------------------------- what else there is

  const visit = (url) => window.open(url, '_blank', 'noopener');
  const more = [
    { items: [
      owned && !collectionOf() && { key: 'sell', label: t('pick.sell'), Icon: HandCoins, onSelect: () => open('sell', { pool: ids }) },
      owned && has('grading') && { key: 'graded', label: t('panel.nowGraded'), Icon: Award, onSelect: () => change(null, { start: { grader: 'PSA' } }), disabled: !full },
      owned && !customId && { key: 'printing', label: t('scan.changePrinting'), Icon: Layers, onSelect: () => open('printing', { pool: ids }) },
      owned && { key: 'history', label: t('history.title'), Icon: History, onSelect: () => open('history') },
    ].filter(Boolean) },
    { items: shopLinks(shown).map(({ key, label, url, search }) => ({ key, label: t(label), Icon: search ? Search : ExternalLink, onSelect: () => visit(url) })) },
    { items: [owned && { key: 'trash', label: t('panel.toTrash', { count: ids.length }), Icon: Trash2, danger: true, onSelect: () => copies.remove(ids) }].filter(Boolean) },
  ].filter(group => group.items.length);

  const pool = over?.pool || ids;
  const reach = reachOf(which, pool, ids);
  const reached = pickCopies(known.filter(row => reach.ids.includes(row.entry_id)), reach.count || reach.ids.length).map(row => row.entry_id);
  const ask = (label) => <WhichCopies label={label} pool={pool.length} all={ids.length} value={which} onChange={setWhich} />;
  const at = tabs.includes(tab) ? tab : !priced ? 'details' : owned ? 'prices' : 'printings';

  return (
    <>
      <div className="card-top">
        <div className={`card-face${isLandscape(face) ? ' card-face--wide' : ''}`}>
          <button type="button" onClick={() => open('zoom')} aria-label={t('inspector.fullScreen')} title={t('inspector.fullScreen')}><CardImage card={face} /></button>
          <MenuButton label={t('panel.picture')} buttonClassName="card-face-menu" note={art.note} groups={[{ items: [
            shown.image_url_back && { key: 'flip', label: t('panel.turn'), Icon: FlipHorizontal2, onSelect: () => setBack(!back) },
            { key: 'zoom', label: t('inspector.fullScreen'), Icon: Maximize2, onSelect: () => open('zoom') },
            ...art.items,
          ].filter(Boolean) }]}><ImageIcon size={18} aria-hidden="true" /></MenuButton>
        </div>
        <div className="card-about">
          {!phone && <h2>{name}</h2>}
          <p>{[shown.set_name, setReference(shown)].filter(Boolean).join(' · ')}</p>
          {!ownArt && pictureOf(shown) && <p className="add-hint">{t('panel.pictureEnglish')}</p>}
          {price > 0 && <strong><Price value={price} currency={shown.price_currency} /></strong>}
          {movedText && <p className={`card-moved ${moved > 0 ? 'home-up' : 'home-down'}`}>{moved > 0 ? <TrendingUp size={16} aria-hidden="true" /> : <TrendingDown size={16} aria-hidden="true" />} {movedText}</p>}
          {owned && (
            <div className="card-marks">
              <button type="button" className="finder-tool" aria-pressed={favorite} disabled={busy} onClick={() => mark(ids, { favorite: !favorite })} aria-label={t('panel.favorite')} title={t('panel.favorite')}><Star size={20} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" /></button>
              <button type="button" className="finder-tool" aria-expanded={tagging} onClick={() => setTagging(!tagging)} aria-label={t('tags.title')} title={t('tags.title')}><Tag size={20} aria-hidden="true" /></button>
              <button type="button" className="finder-tool" aria-expanded={note !== null} disabled={!full} onClick={() => setNote(note === null ? (notes.length === 1 ? notes[0] : '') : null)} aria-label={t('panel.note')} title={t('panel.note')}><Pencil size={20} aria-hidden="true" /></button>
            </div>
          )}
        </div>
      </div>

      {tagging && <TagPicker tags={tags} value={shared} onChange={saveTags} onCreate={createTag} showToast={showToast} compact />}
      {!tagging && (shared.length > 0 || some.length > 0) && (
        <p className="card-tags">
          {shared.map(id => tagById.get(id) && <span key={id} style={tagChipStyle(tagById.get(id).color)}>{tagById.get(id).name}</span>)}
          {some.map(id => tagById.get(id) && <span key={id} title={t('tags.onSome')} className="card-tag-some">{tagById.get(id).name}</span>)}
        </p>
      )}
      {note !== null ? (
        <form className="card-note" onSubmit={saveNote}>
          <textarea className="input-control" rows={3} maxLength={4000} autoFocus aria-label={t('panel.note')} value={note} onChange={(e) => setNote(e.target.value)} placeholder={notes.length > 1 ? t('panel.notesDiffer') : undefined} />
          <span>
            <button type="button" className="btn btn-secondary" onClick={() => setNote(null)}>{t('common.cancel')}</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{t('common.save')}</button>
          </span>
        </form>
      ) : notes.filter(Boolean).map(text => <p key={text} className="card-note-said">{text}</p>)}

      <div className="card-have">
        <h3>{!owned ? t('panel.none') : total > ids.length ? t('panel.someOf', { count: ids.length, total }) : t('panel.youHave', { count: ids.length })}</h3>
        {owned && <button type="button" className="finder-link" onClick={() => open('add', { card: { ...shown, id: shown.card_id || shown.id, game } })}><Plus size={16} aria-hidden="true" /> {t('panel.addKind')}</button>}
      </div>
      {!owned && (
        <div className="card-want">
          <button type="button" data-autofocus className="btn btn-primary" onClick={() => open('add', { card: { ...card, game }, start })}><Plus size={18} aria-hidden="true" /> {t('panel.addOne')}</button>
          <WishlistHeart card={shown} showToast={loud} variant="button" />
        </div>
      )}
      {owned && (
        <ul className="card-copies" aria-busy={busy}>
          {!rows && <li><div className="spinner" /></li>}
          {rows?.length === 0 && <li role="status">{t('stack.errCopies')}</li>}
          {groups.map(group => {
            const one = group.sample;
            const kind = kindText(t, one, game);
            const place = placeText(t, placeOfCopy(one));
            return (
              <li key={group.key}>
                <div>
                  <button type="button" className="card-kind" onClick={() => change(group)} title={t('panel.changeThis')}>{kind}{Number(one.is_trade) === 1 && <i>{t('cards.trade')}</i>}</button>
                  {one.location_id && onViewStorage
                    ? <button type="button" className="card-place" onClick={() => onViewStorage(one)} title={t('inspector.viewInStorage')}><MapPin size={14} aria-hidden="true" /> {place}</button>
                    : <span className="card-place"><MapPin size={14} aria-hidden="true" /> {place}</span>}
                </div>
                <span className="count-stepper">
                  <button type="button" disabled={busy} onClick={() => copies.remove(pickCopies(known.filter(row => group.ids.includes(row.entry_id)), 1).map(row => row.entry_id))} aria-label={t('panel.fewer', { kind })}><Minus size={16} aria-hidden="true" /></button>
                  <b>{group.count}</b>
                  <button type="button" disabled={busy || !!one.cert_number} onClick={() => copies.addLike(group)} aria-label={t('panel.oneMore', { kind })}><Plus size={16} aria-hidden="true" /></button>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {total > ids.length && <button type="button" className="finder-link card-every" onClick={() => copies.showAll(everyId)}>{t('panel.showAll', { count: total })}</button>}

      <div className="card-acts">
        {owned && tradeItems.length > 0 && (
          <MenuButton label={t('panel.trade')} buttonClassName="card-act" groups={[{ items: tradeItems }]} note={forTrade.length > 0 ? t('stack.forTrade', { count: forTrade.length, total: ids.length }) : undefined}>
            <ArrowLeftRight size={18} aria-hidden="true" />{t('panel.trade')}
          </MenuButton>
        )}
        {owned && has('decks') && <span className="card-act"><Swords size={18} aria-hidden="true" />{t('panel.deck')}<AddToDeckSelect onAdd={addToDeck} label={t('deck.addToDeck')} /></span>}
        <span className="card-act"><ListChecks size={18} aria-hidden="true" />{t('panel.list')}<AddToListSelect cardIds={[shown.card_id || shown.id]} game={game} showToast={showToast} /></span>
        {more.length > 0 && <MenuButton label={t('panel.more')} buttonClassName="card-act" groups={more}><MoreHorizontal size={18} aria-hidden="true" />{t('panel.more')}</MenuButton>}
      </div>

      <div className="card-tabs" role="group" aria-label={t('panel.about')}>
        {tabs.map(key => <button key={key} type="button" className="finder-chip" aria-pressed={at === key} onClick={() => onTab(key)}>{t(`panel.${key}`)}</button>)}
      </div>
      <div className="card-tab">
        {at === 'prices' && <CardPrices card={shown} price={marketPrice(shown, shown.printing)} rows={full} />}
        {at === 'printings' && <CardPrintings card={shown} owned={owned} onAdd={(one) => open('add', { card: { ...one, game } })} onWrong={() => open('printing', { pool: ids })} showToast={showToast} />}
        {at === 'details' && <CardDetails card={shown} rows={full} onViewTrade={onViewTrade && ((trade) => { onViewTrade(trade); if (!beside) onClose(); })} />}
        {/* The panel has the card as it was opened, so it closes and the page reads it again. */}
        {customId && at === 'details' && <CustomCardActions cardId={customId} showToast={showToast} onChanged={() => { onChanged(); onClose(); }} />}
      </div>

      {/* At the end of the page: the panel beside the cards has a stacking order of its own. */}
      {over && createPortal(<>
      {over.what === 'zoom' && <CardImageZoom card={face} onClose={closeOver} />}
      {over.what === 'form' && full && <CopyForm rows={full} pool={over.pool || ids} how={over.how} start={over.start} copies={copies} onClose={closeOver} showToast={showToast} />}
      {over.what === 'add' && (
        <AddCardDialog card={over.card} start={over.start} onClose={closeOver} showToast={showToast} onUndone={() => copies.settle(ids)}
          // Another printing of it is another card, which this panel does not show.
          onAdded={({ lines, card: made }) => copies.settle(owned && made.id !== (shown.card_id || shown.id) ? ids : [...ids, ...lines.flatMap(line => line.ids)])} />
      )}
      {over.what === 'sell' && (
        <SellCopiesDialog entryIds={reached} showToast={showToast} onClose={closeOver} head={ask(t('panel.sell', { count: ids.length }))}
          onDone={(result) => copies.settle(result?.undone ? ids : ids.filter(id => !reached.includes(id)))} />
      )}
      {over.what === 'printing' && (
        <Modal onClose={closeOver} labelledBy="card-printing" overlayClassName="modal-overlay modal-overlay--sheet" className="add-card-dialog copy-form">
          <div className="add-sheet-head">
            <h2 id="card-printing">{t('scan.changePrinting')}</h2>
            <button type="button" className="finder-tool" onClick={closeOver} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
          </div>
          {ask(t('panel.change', { count: ids.length }))}
          <PrintingPicker card={{ ...shown, card_id: shown.card_id || shown.id }} showToast={showToast}
            onPick={async (one) => { if (await copies.edit(reach.ids, { card_id: one.id }, { count: reach.count })) closeOver(); }} />
        </Modal>
      )}
      {over.what === 'history' && (
        <Modal onClose={closeOver} labelledBy="card-history" overlayClassName="modal-overlay modal-overlay--sheet" className="add-card-dialog copy-form">
          <div className="add-sheet-head">
            <h2 id="card-history">{t('history.title')}</h2>
            <button type="button" className="finder-tool" onClick={closeOver} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
          </div>
          {(groups.length ? groups : [{ key: 'one', ids, sample: shown }]).map(group => (
            <section key={group.key}>
              {groups.length > 1 && <h3>{kindText(t, group.sample, game)}</h3>}
              <CopyHistory entryId={group.ids[0]} game={game} />
            </section>
          ))}
        </Modal>
      )}
      </>, document.body)}
    </>
  );
}
