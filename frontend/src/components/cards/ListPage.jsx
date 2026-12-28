import { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Heart, Library, MoreHorizontal, Pencil, Plus, Search, Share2, ShoppingCart, Trash2, X } from 'lucide-react';
import CardImage from '../CardImage';
import MenuButton from '../MenuButton';
import MixedBar from '../MixedBar';
import Modal from '../Modal';
import AddFinder from '../finder/AddFinder';
import CardsHead from './CardsHead';
import { goToTab } from '../../utils/router';
import { wishlist } from '../../utils/wishlist';
import { gameLabel, gameOfCard, LEGACY_GAME, showsWorth } from '../../utils/games';
import { useCurrentGame } from '../../utils/currentGame';
import { useAdoptGame } from '../../utils/useAdoptGame';
import { useMixedGames } from '../../utils/mixedGames';
import { displayName, setCode } from '../../utils/languages';
import { CONDITIONS, conditionLabel } from '../../utils/cardOptions';
import { activeCurrencySymbol, priceText } from '../../utils/formatPrice';
import { convertPrice, totalPrices } from '../../utils/convertPrice';
import { shopLinks } from '../../utils/marketplaceLinks';
import { useFx } from '../../utils/useFx';
import { usePhone } from '../../utils/useMediaQuery';
import { copyText } from '../../utils/clipboard';
import { currencyTotals, filterItems, inBudget, listAsText, summaryOf } from '../../utils/listText';
import { buildMassEntry, massEntryPage, productLine } from '../../utils/tcgMassEntryUrl';
import { loadStoredUser } from '../../utils/storedUser';
import { useShareOrigin } from '../../utils/shareOrigin';
import GoneThing from '../GoneThing';
import { useT } from '../../utils/i18n';
import { sendJson } from '../../utils/request';
import { useApi } from '../../utils/useApi';
import { usualFinish } from '../../utils/addFlow';
import { addedUndo, trashUndo, undoToast } from '../../utils/undo';
import { failureText } from '../../utils/apiError';

const gameOfItem = (item) => gameOfCard(item.card) || LEGACY_GAME;
const NONE = [];

// The default Wishlist is made by the first heart; until then, say how.
export function WishlistStartHint() {
  const { t } = useT();
  return (
    <div className="cards-none">
      <Heart size={30} aria-hidden="true" />
      <p><b>{t('wishlist.startTitle')}</b></p>
      <p>{t('wishlist.startHint')}</p>
      <button type="button" className="btn btn-secondary" onClick={() => goToTab('sets')}><Library size={15} aria-hidden="true" /> {t('wishlist.browseSets')}</button>
    </div>
  );
}

// A list's name, and a note about it.
function EditList({ list, onSave, onClose }) {
  const { t } = useT();
  const [name, setName] = useState(list.name);
  const [notes, setNotes] = useState(list.notes || '');
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    if (!await onSave({ name: name.trim(), notes })) setBusy(false);
  };
  return (
    <Modal onClose={onClose} label={t('lists.editList')} dirty={!busy && (name !== list.name || notes !== (list.notes || ''))} className="glass-panel cards-dialog">
      <div className="add-sheet-head">
        <h2>{t('lists.editList')}</h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      <form className="cards-edit" onSubmit={save}>
        <label className="add-field"><span>{t('lists.name')}</span><input className="input-control" data-autofocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></label>
        <label className="add-field"><span>{t('lists.notesPlaceholder')}</span><textarea className="input-control" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></label>
        <button type="submit" className="btn btn-primary" disabled={!name.trim() || busy}>{t('common.save')}</button>
      </form>
    </Modal>
  );
}

// A number that is saved when the field is left, or on Enter.
function Amount({ value, onSave, ...rest }) {
  return (
    <input
      type="number" className="input-control" defaultValue={value ?? ''} key={value ?? ''} {...rest}
      onBlur={(e) => { if (e.target.value !== String(value ?? '')) onSave(e.target.value, e.target); }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    />
  );
}

// One wanted card: which of it will do, in what condition, how many and up to what price,
// what it costs now, and "Got it".
function Wanted({ item, game, faded, busy, onChange, onGotIt, onRemove }) {
  const { t } = useT();
  const { show, currency, fx } = useFx();
  const name = displayName(item.card);
  const most = item.price_max == null ? null : show(item.price_max, item.price_max_currency);
  const now = item.unit_price == null ? null : show(item.unit_price, item.price_currency);
  const fits = inBudget(now, most);
  const got = item.missing === 0;
  // eBay's price filter is in dollars: no rate, no limit in the link.
  const max = item.price_max == null ? null : convertPrice(item.price_max, item.price_max_currency || 'USD', 'USD', fx);
  const shops = shopLinks({ ...item.card, game: gameOfItem(item) }, { max }).map(({ key, label, url, search }) => (
    { key, label: t(label), Icon: search ? Search : ExternalLink, onSelect: () => window.open(url, '_blank', 'noopener') }
  ));
  const setMost = (raw) => onChange(item, { price_max: raw === '' ? null : Number(raw), price_max_currency: currency });
  const setMany = (raw, field) => {
    const n = parseInt(raw, 10);
    if (n >= 1) onChange(item, { quantity_wanted: Math.min(n, 9999) });
    else field.value = item.quantity_wanted;
  };
  return (
    <tr className={faded ? 'faded' : undefined}>
      <td>
        <div className="trash-card">
          <CardImage card={item.card} alt="" loading="lazy" />
          <div>
            <b>{name}</b>
            <span>{[game && gameLabel(game, true), item.card.set_name, item.card.number && `#${item.card.number}`].filter(Boolean).join(' · ')}</span>
            {item.owned > 0 && <span className={got ? 'list-good' : undefined}>{got ? t('lists.haveAll') : t('lists.haveSome', { owned: item.owned, wanted: item.quantity_wanted })}</span>}
            {item.notes && <span>{item.notes}</span>}
          </div>
        </div>
      </td>
      <td data-label={t('bulkEdit.version')}>
        <select className="select-control list-field" value={item.any_printing ? 'any' : 'one'} disabled={busy} title={t('lists.anyPrintingHint')} aria-label={`${t('bulkEdit.version')}: ${name}`} onChange={(e) => onChange(item, { any_printing: e.target.value === 'any' })}>
          <option value="one">{t('lists.thisOne')}</option><option value="any">{t('lists.anyOne')}</option>
        </select>
      </td>
      <td data-label={t('card.condition')}>
        <select className="select-control list-field" value={item.condition_min === CONDITIONS.at(-1) ? '' : item.condition_min || ''} disabled={busy} aria-label={`${t('card.condition')}: ${name}`} onChange={(e) => onChange(item, { condition_min: e.target.value || null })}>
          <option value="">{t('lists.anyCondition')}</option>
          {/* At least the worst condition is any condition. */}
          {CONDITIONS.slice(0, -1).map((c, i) => <option key={c} value={c}>{i ? t('lists.orBetter', { condition: conditionLabel(t, c) }) : conditionLabel(t, c)}</option>)}
        </select>
      </td>
      <td data-label={t('lists.colWant')}><Amount value={item.quantity_wanted} onSave={setMany} min="1" max="9999" step="1" disabled={busy} className="input-control list-field list-count" aria-label={`${t('lists.wantedQty')}: ${name}`} /></td>
      <td className="cards-num" data-label={t('lists.colMost')}>
        <span className="list-most"><i aria-hidden="true">{activeCurrencySymbol()}</i><Amount value={most?.amount} onSave={setMost} min="0" step="any" inputMode="decimal" disabled={busy} placeholder="–" className="input-control list-field" aria-label={`${t('lists.colMost')}: ${name}`} /></span>
      </td>
      <td className={`cards-num${fits ? ' list-good' : ''}`} data-label={t('find.price')}><b>{now ? now.text : t('lists.noPrice')}</b>{fits && <span>{t('lists.inBudget')}</span>}</td>
      <td>
        <div className="cards-row-acts">
          <button type="button" className="finder-chip" disabled={busy} onClick={() => onGotIt(item)} title={t(item.missing > 0 ? 'addFlow.gotItHint' : 'addFlow.gotItOneMoreHint', { count: Math.max(1, item.missing) })}><Check size={16} aria-hidden="true" /> {t('addFlow.gotIt')}</button>
          <MenuButton label={`${t('shop.where')}: ${name}`} title={t('shop.where')} buttonClassName="finder-tool" groups={[{ items: shops }]}><ShoppingCart size={17} aria-hidden="true" /></MenuButton>
          <button type="button" className="finder-tool" disabled={busy} onClick={() => onRemove(item)} aria-label={`${t('lists.removeCard')}: ${name}`} title={t('lists.removeCard')}><X size={17} aria-hidden="true" /></button>
        </div>
      </td>
    </tr>
  );
}

// One list on the Cards page (CardsPage.jsx), its cards counted against the collection.
// The default Wishlist, which the hearts on cards fill, is one like the others.
//
// `onPick` opens what else the page can show. `onGone` leaves a list that is not there,
// `onDeleted` runs after its Delete, and with its id once that is undone, `onChanged` after its name or its
// cards changed, and `onUpdate` after a "Got it" changed the collection (every tab reads
// again).
export default function ListPage({ listId, active = true, statsTrigger, showToast, onPick, onGone, onDeleted, onChanged, onUpdate }) {
  const { t } = useT();
  const { fx, currency } = useFx();
  const phone = usePhone();
  const here = useCurrentGame();
  const [filter, setFilter] = useState('all');
  const [dialog, setDialog] = useState(null); // 'edit' or 'add'
  const [busy, setBusy] = useState(false);
  const { data: detail, error, refetch } = useApi(`/api/lists/${listId}`, null, { enabled: active, deps: [statsTrigger] });

  // A heart pressed elsewhere changed the Wishlist.
  const isDefault = !!detail?.is_default;
  const user = loadStoredUser();
  const shared = isDefault && !!user?.share_enabled && !!user.share_token;
  const origin = useShareOrigin(shared);
  const read = useRef(refetch);
  read.current = refetch;
  const quiet = useRef(false);
  useEffect(() => (isDefault ? wishlist.subscribe(() => { if (!quiet.current) read.current(); }) : undefined), [isDefault]);

  const gone = error?.status === 404;
  useEffect(() => {
    if (!error || gone) return;
    console.error(error);
    showToast(t('lists.errLoad'), { error: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- said once per failure
  }, [error]);

  // A list of one game puts the app in it; one of any game shows its cards of the app's.
  useAdoptGame(active, detail?.game || null);
  const { shown, isOther, bar } = useMixedGames(detail?.items || NONE, gameOfItem, { only: detail?.game });

  // One write at a time: overlapping ones would each send what the same stale page says.
  const write = async (fn) => {
    if (busy) return false;
    setBusy(true);
    let ok = false;
    try {
      await fn();
      ok = true;
    } catch (err) {
      console.error(err);
      showToast(failureText(t, err, 'lists.errUpdate'), { error: true });
    }
    await refetch();
    if (isDefault) { quiet.current = true; await wishlist.load({ force: true }); quiet.current = false; }
    onChanged();
    setBusy(false);
    return ok;
  };
  const url = `/api/lists/${listId}`;
  const change = (item, patch) => write(() => sendJson(`${url}/items/${item.id}`, 'PUT', patch));
  const add = (card) => write(() => sendJson(`${url}/items`, 'POST', { card_id: card.id }));
  const remove = (item) => {
    const { card_id, quantity_wanted, any_printing, condition_min, language, notes, price_max, price_max_currency } = item;
    const back = () => write(() => sendJson(`${url}/items`, 'POST', { card_id, quantity_wanted, any_printing, condition_min, language, notes, price_max, price_max_currency }));
    return write(() => sendJson(`${url}/items/${item.id}`, 'DELETE')).then((ok) => {
      if (ok) showToast(t('lists.removed', { name: displayName(item.card) }), { onAction: back });
    });
  };
  const saveList = async (values) => {
    const ok = await write(() => sendJson(url, 'PUT', values));
    if (ok) setDialog(null);
    return ok;
  };
  const deleteList = async () => {
    let data;
    try {
      ({ data } = await sendJson(url, 'DELETE'));
    } catch (err) {
      showToast(failureText(t, err, 'lists.errDelete'), { error: true });
      return;
    }
    showToast(t('toast.deleted', { name: detail.name }), undoToast(trashUndo(data), { showToast, t, onDone: () => { onDeleted(listId); if (isDefault) wishlist.load({ force: true }); } }));
    if (isDefault) wishlist.load({ force: true });
    onDeleted();
  };

  // "Got it": the copies the item still wants go into the collection (the server
  // works out how many, the language and the condition: POST .../acquire), in the
  // finish an add form would start on. On a wishlist an item that is now covered
  // leaves it. Undo deletes the new copies and puts the item back.
  const collectionChanged = () => { onUpdate(); if (isDefault) wishlist.load({ force: true }); };
  const gotIt = async (item) => {
    if (busy) return;
    setBusy(true);
    try {
      const { data } = await sendJson(`${url}/items/${item.id}/acquire`, 'POST', { printing: usualFinish(item.card, gameOfItem(item)) });
      const undo = addedUndo(data.ids, data.removed_item ? { listId, item: data.removed_item } : null);
      showToast(
        t(data.item_removed ? 'addFlow.gotItRemoved' : 'addFlow.gotItAdded', { count: data.added, name: displayName(item.card) }),
        undoToast(undo, { showToast, t, onDone: collectionChanged }),
      );
      collectionChanged();
    } catch (err) {
      console.error(err);
      showToast(failureText(t, err, 'addFlow.errGotIt'), { error: true });
    }
    setBusy(false);
  };

  if (gone) return <><CardsHead title="" onPick={onPick} /><GoneThing kind="list" id={listId} all={t('cards.all')} onAll={onGone} onBack={() => { refetch(); onChanged?.(); }} showToast={showToast} /></>;
  if (!detail) return <><CardsHead title="" onPick={onPick} />{!error && <div key="wait" className="spinner" />}</>;

  // ---------------------------------------------------------------- buying them

  const s = summaryOf(shown);
  const cost = totalPrices(currencyTotals(s.missing_value), currency, fx);
  const price = cost.total != null ? priceText(cost.total, cost.currency) : cost.subtotals.map(x => priceText(x.amount, x.currency)).join(' + ');
  const priced = showsWorth(detail.game || here, cost.total ?? 1);
  const converted = cost.converted ? t('fx.convertedTotal', { currency: cost.currency, date: cost.date }) : undefined;
  const copyAll = async () => {
    const text = listAsText(shown, { useMissing: s.missing > 0 });
    if (!text) { showToast(t('lists.copyEmpty')); return; }
    if (await copyText(text)) showToast(t('lists.copied')); else showToast(t('lists.errCopy'), { error: true });
  };
  const shareUrl = shared ? `${origin}/share/${user.share_token}?list=wishlist` : null;
  const share = async () => { if (await copyText(shareUrl)) showToast(t('lists.linkCopied')); else showToast(t('lists.errCopy'), { error: true }); };

  // TCGplayer takes a list of one game at a time.
  const toBuy = shown.filter(item => item.missing > 0 && !isOther(item));
  const buyGame = detail.game || here || (new Set(toBuy.map(gameOfItem)).size === 1 ? gameOfItem(toBuy[0]) : null);
  const buy = async () => {
    const languages = new Set(toBuy.map(item => item.card.language || 'English'));
    const language = languages.size === 1 ? [...languages][0] : 'English';
    const { url: link, text } = buildMassEntry(toBuy.map(({ card, missing }) => ({ quantity: missing, name: card.name, setCode: buyGame === 'mtg' ? setCode(card) : null, number: card.number, productId: card.tcgplayer_product_id })), { game: buyGame, language });
    if (link) { window.open(link, '_blank', 'noopener'); return; }
    // Too long for a link: the list goes on the clipboard and the page opens empty.
    const page = massEntryPage(buyGame, language);
    const copying = copyText(text); // before the page takes the focus
    window.open(page, '_blank', 'noopener');
    if (await copying) showToast(t('massEntry.copied')); else showToast(t('massEntry.copyFailed'), { error: true });
  };

  // ---------------------------------------------------------------- the page

  const items = filterItems(shown, filter);
  const onIt = new Set(detail.items.map(item => item.card_id));
  const about = shown.length > 0 && (
    <span title={converted}>
      {[t('cards.nCards', { count: s.wanted }), priced && s.missing > 0 && price && t('lists.toBuy', { price }), priced && s.unpriced > 0 && t('lists.unpriced', { count: s.unpriced })].filter(Boolean).join(' · ')}
    </span>
  );
  const canBuy = toBuy.length > 0 && buyGame && productLine(buyGame);
  const menu = [
    phone && canBuy && { key: 'buy', label: t('lists.buy'), Icon: ExternalLink, onSelect: buy },
    { key: 'copy', label: t('lists.copyText'), Icon: Copy, onSelect: copyAll, disabled: !shown.length },
    shareUrl && { key: 'share', label: t('lists.share'), Icon: Share2, onSelect: share },
    { key: 'edit', label: t('lists.editList'), Icon: Pencil, onSelect: () => setDialog('edit') },
    { key: 'delete', label: t('lists.deleteList'), Icon: Trash2, onSelect: deleteList, danger: true },
  ].filter(Boolean);

  return (
    <>
      <CardsHead title={detail.name} about={about} onPick={onPick}>
        <button type="button" className="finder-chip" onClick={() => setDialog('add')}><Plus size={16} aria-hidden="true" /> {t('addMenu.title')}</button>
        {!phone && canBuy && <button type="button" className="finder-chip list-buy" onClick={buy}><ExternalLink size={16} aria-hidden="true" /> {t('lists.buy')}</button>}
        <MenuButton label={t('lists.menu')} buttonClassName="finder-tool" groups={[{ items: menu }]}><MoreHorizontal size={18} aria-hidden="true" /></MenuButton>
      </CardsHead>
      {detail.notes && <p className="list-notes">{detail.notes}</p>}
      {s.owned > 0 && (
        <div className="list-filters" role="group" aria-label={t('cards.show')}>
          {['all', 'missing', 'owned'].map(f => (
            <button key={f} type="button" className="finder-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>{t(`lists.filter.${f}`)}</button>
          ))}
        </div>
      )}
      {bar && <MixedBar {...bar} />}
      {items.length === 0 ? (
        <div className="cards-none">
          {detail.items.length === 0 ? <><p><b>{t('lists.nothingOn', { name: detail.name })}</b></p><p>{t('lists.emptyList')}</p><button type="button" className="btn btn-primary" onClick={() => setDialog('add')}>{t('addMenu.title')}</button></> : <p>{t('lists.noFilterMatches')}</p>}
        </div>
      ) : (
        <>
          <div className="glass-panel cards-table list-table">
            <table>
              <thead><tr>
                <th scope="col">{t('find.col.name')}</th><th scope="col">{t('bulkEdit.version')}</th><th scope="col">{t('card.condition')}</th>
                <th scope="col">{t('lists.colWant')}</th><th scope="col" className="cards-num">{t('lists.colMost')}</th><th scope="col" className="cards-num">{t('find.price')}</th><th aria-hidden="true" />
              </tr></thead>
              <tbody>
                {items.map(item => (
                  <Wanted key={item.id} item={item} game={!detail.game && (!here || isOther(item)) ? gameOfItem(item) : null} faded={isOther(item)} busy={busy} onChange={change} onGotIt={gotIt} onRemove={remove} />
                ))}
              </tbody>
            </table>
          </div>
          <p className="list-notes">{t('lists.gotItMoves')}</p>
        </>
      )}
      {dialog === 'edit' && <EditList list={detail} onSave={saveList} onClose={() => setDialog(null)} />}
      {dialog === 'add' && (
        <AddFinder title={t('lists.addTo', { name: detail.name })} game={detail.game} label={t('common.add')} Icon={Heart} has={(card) => onIt.has(card.id)} onAdd={add} onClose={() => setDialog(null)}>
          {t('lists.anyHint')}
        </AddFinder>
      )}
    </>
  );
}
