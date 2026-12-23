import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Coins, Plus } from 'lucide-react';
import { isDeviceMode } from '../../apiBase';
import { apiErrorText } from '../../utils/apiError';
import { trashUndo, undoToast } from '../../utils/undo';
import { useT } from '../../utils/i18n';
import { isAbortError, sendJson } from '../../utils/request';
import { navigate, navigateUp, setTabParam, useTabParam } from '../../utils/router';
import { routePath } from '../../utils/routes';
import { openTrades, tradesPage } from '../../utils/tradeView';
import { formatCount } from '../../utils/translate';
import {
  composerSaleRequest, costText, locationOptions as listLocations, ownOfferItems, parseRecipient, pendingTransfers, sameUser,
} from '../../utils/transferView';
import { useAdoptGame } from '../../utils/useAdoptGame';
import { useStableCallback } from '../../utils/useStableCallback';
import HistoricalTradeModal from './HistoricalTradeModal';
import ItemDetailsModal from './ItemDetailsModal';
import OfferPage from './OfferPage';
import OpenTrades from './OpenTrades';
import SalesList from './SalesList';
import TradesOptIn from './TradesOptIn';
import TransferComposer from './TransferComposer';
import TransferHistory from './TransferHistory';
import { useComposer } from './useComposer';
import { useTransfers } from './useTransfers';

const RESPONSE_TOASTS = { accept: 'transfer.accepted', reject: 'transfer.rejected', cancel: 'transfer.cancelled' };
const LISTS = { open: 'trades.open', finished: 'trades.finished', sales: 'trades.sales' };
const go = (page) => navigate(routePath('trades', page === 'open' ? null : page));

// The Trades page: what is open with whom, what is finished, what was sold, an offer on a
// page of its own (/trades/offers/12) and the form for a new trade (/trades/new). The
// address says which. Data and writes live in useTransfers, the form's state in useComposer.
//
// On a phone in device mode only the external deals exist (utils/tradeAccess).
// On a server, trading with members is opt-in: until the member turns it on
// their lists stay readable and the page explains how to.
//
// initialOffer ({ requestId, entryId } or { requestId, type: 'sealed', unitId })
// comes from a card's or sealed unit's "Propose trade"; historyFocus
// ({ requestId, type: 'internal' | 'historical' | 'external', id }) from a
// card's provenance link. Each is acknowledged through its callback.
function TradesPage({
  user,
  active = true,
  statsTrigger,
  deviceMode = isDeviceMode(),
  showToast,
  onUpdateUser,
  onCollectionChanged,
  initialOffer,
  historyFocus,
  onInitialOfferHandled,
  onHistoryFocusHandled,
}) {
  const { t, locale } = useT();
  const data = useTransfers({ user, active, statsTrigger, deviceMode });
  const { access, me } = data;
  const composer = useComposer();
  const { page, id: offerId } = tradesPage(useTabParam('trades'));
  // Something to know about what was just written down, said where it is shown.
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const [detailItem, setDetailItem] = useState(null);
  const [pastTradeModal, setPastTradeModal] = useState(null);
  const [historyTarget, setHistoryTarget] = useState(null);
  useAdoptGame(active && page === 'new', composer.state.game, 'trade');

  const ownItems = useMemo(() => ownOfferItems(data.cards, data.sealed), [data.cards, data.sealed]);
  const ownItemsByKey = useMemo(() => new Map(ownItems.map(item => [`${item.type}:${item.id}`, item])), [ownItems]);
  const cardsById = useMemo(() => new Map(data.cards.map(card => [card.entry_id, card])), [data.cards]);
  const locations = useMemo(() => listLocations(data.cards, t), [data.cards, t]);
  const pending = useMemo(() => pendingTransfers(data.transfers.items, me), [data.transfers.items, me]);
  // Where a copy of yours offered on an open proposal sits now.
  const locateCard = (item) => (item.item_type === 'card' && sameUser(item.from_user_id, me)
    ? cardsById.get(item.source_collection_id) || null
    : null);

  const showError = (err, fallbackKey) => {
    if (isAbortError(err)) return;
    const code = err?.body?.code;
    if (code === 'trades_disabled') data.markTradesOff();
    // Answered elsewhere meanwhile (the other member, another device): show
    // where it stands now rather than the stale "pending".
    if (code === 'not_pending') {
      data.transfers.refresh();
      data.historical.refresh();
    }
    setError(apiErrorText(t, err?.body, fallbackKey));
  };

  // One write at a time, its refusal shown above the pages. Resolves to the
  // work's result, or null when it failed.
  const run = async (fallbackKey, work) => {
    setSaving(true);
    setError('');
    try {
      return await work();
    } catch (err) {
      showError(err, fallbackKey);
      return null;
    } finally {
      setSaving(false);
    }
  };

  // The form is done with: the list its trade is in takes its place, so Back skips it.
  const done = (list) => setTabParam('trades', list === 'open' ? null : list, { replace: true });

  const enableTrades = async () => {
    setEnabling(true);
    setError('');
    try {
      const { data: body } = await sendJson('/api/auth/settings', 'PUT', { trades_enabled: true });
      if (body?.user) onUpdateUser?.(body.user);
      showToast?.(t('settings.tradesOn'));
    } catch (err) {
      showError(err, 'settings.errTrades');
    } finally {
      setEnabling(false);
    }
  };

  const submit = () => {
    const { state } = composer;
    const recipient = parseRecipient(state.recipient);
    // A sale: the copies sold leave through the trash, so the toast offers Undo
    // (its batch), which takes the sale back.
    if (state.type === 'sale' && !state.countering) {
      const body = composerSaleRequest(state);
      if (!body) return undefined;
      return run('sale.errSave', async () => {
        const result = await data.saveExternalDeal(body);
        const count = body.given_items.reduce((n, item) => n + (item.quantity || 1), 0);
        const undo = result?.trash_batch ? { kind: 'trash', batch: result.trash_batch } : null;
        showToast?.(t('sale.recorded', { count }), undoToast(undo, {
          showToast,
          t,
          onDone: () => {
            data.refreshSales();
            data.reloadInventory();
            onCollectionChanged?.();
          },
        }));
        composer.reset();
        setNotice(result?.warnings?.length ? { page: 'sales', text: t('transfer.external.deckWarning') } : null);
        done('sales');
        onCollectionChanged?.();
      });
    }
    if (recipient.kind === 'contact') {
      const both = state.type === 'trade';
      return run('transfer.external.errSave', async () => {
        const result = await data.saveExternalDeal({
          contact_id: Number(recipient.id),
          transaction_type: state.type,
          given_items: both || state.giftDirection === 'given' ? Object.values(state.offered) : [],
          received_items: both || state.giftDirection === 'received' ? state.received : [],
          message: state.message,
        });
        // Cards given away go to the trash (trash_batch), so a mistake can
        // still be put right there; the record of the deal stays either way.
        showToast?.(t(result?.trash_batch ? 'transfer.external.savedTrash' : 'transfer.external.saved'));
        composer.reset();
        setNotice(result?.warnings?.length ? { page: 'finished', text: t('transfer.external.deckWarning') } : null);
        done('finished');
        onCollectionChanged?.();
      });
    }
    const countering = state.countering;
    return run('transfer.errSave', async () => {
      const body = {
        recipient_id: Number(recipient.id),
        transfer_type: countering ? 'trade' : state.type,
        offered_items: Object.values(state.offered),
        requested_items: countering || state.type === 'trade' ? Object.values(state.requested) : [],
        message: state.message,
      };
      if (countering) await data.counter(countering, body);
      else await data.propose(body);
      showToast?.(t(countering ? 'transfer.counterSent' : 'transfer.proposalSent'));
      composer.reset();
      done('open');
    });
  };

  const respond = (transfer, action) => run('transfer.errAction', async () => {
    await data.respond(transfer, action);
    showToast?.(t(RESPONSE_TOASTS[action]));
    if (offerId === transfer.id) navigateUp('/trades');
    if (action === 'accept') onCollectionChanged?.();
  });

  // The form, as it was left, unless it was for something else: a counter or a sale.
  const start = (changes = {}) => {
    const { countering, type } = composer.state;
    const selling = changes.type === 'sale';
    if (countering || (type === 'sale') !== selling) composer.begin(changes);
    else if (changes.recipient) composer.setRecipient(changes.recipient);
    setError('');
    go('new');
  };

  const startCounter = (transfer) => {
    composer.startCounter(transfer, ownItemsByKey);
    setError('');
    go('new');
  };

  // The past-trade dialog shows its own refusals. One saying trading is off
  // closes it (the opt-in takes its place), so that one is shown here too.
  const inDialog = work => async (...args) => {
    try {
      return await work(...args);
    } catch (err) {
      if (err?.body?.code === 'trades_disabled') showError(err, 'transfer.errAction');
      throw err;
    }
  };

  const cancelPastTrade = trade => run('historical.errCancel', async () => {
    await data.cancelPastTrade(trade.id);
    showToast?.(t('historical.cancelled'));
  });

  // Declining a recorded trade sent to you, from its row: what the review
  // dialog's Decline does, for a member with trading off, who cannot confirm.
  const declinePastTrade = trade => run('historical.errReject', async () => {
    await data.rejectPastTrade(trade.id);
    showToast?.(t('historical.rejected'));
  });

  // A card's or sealed unit's "Propose trade". The inventory may be older than
  // the copy (added on another tab since), so a miss reloads it before the
  // copy is called gone.
  const handledOffer = useRef(null);
  const takeOffer = useStableCallback(async (request) => {
    const type = request.type === 'sealed' ? 'sealed' : 'card';
    const id = type === 'sealed' ? request.unitId : request.entryId;
    const find = (cards, sealed) => (type === 'sealed'
      ? sealed.find(unit => String(unit.id) === String(id))
      : cards.find(card => String(card.entry_id) === String(id)));
    let item = find(data.cards, data.sealed);
    if (!item) {
      const fresh = await data.reloadInventory();
      item = find(fresh.cards || [], fresh.sealed || []);
    }
    if (handledOffer.current !== request.requestId) return;
    if (item) {
      composer.startOffer(type, type === 'sealed' ? item.id : item.entry_id, item.game, request.sale ? 'sale' : 'trade');
      setError('');
      setTabParam('trades', 'new');
    } else {
      showToast?.(t(type === 'sealed' ? 'transfer.sealedUnavailable' : 'transfer.cardUnavailable'));
    }
    onInitialOfferHandled?.(request.requestId);
  });
  const inventoryLoading = data.inventoryLoading;
  useEffect(() => {
    if (!initialOffer || inventoryLoading || handledOffer.current === initialOffer.requestId) return;
    handledOffer.current = initialOffer.requestId;
    takeOffer(initialOffer);
  }, [initialOffer, inventoryLoading, takeOffer]);

  // A card's provenance link: find the record, loading older pages of its list
  // until it turns up, then show it where it is: a sale among the sales, anything else among
  // what is finished.
  const handledFocus = useRef(null);
  const takeFocus = useStableCallback(async (focus) => {
    const matches = item => String(item.id) === String(focus.id);
    const lists = { internal: [data.transfers], historical: [data.historical], external: [data.deals, data.sales] }[focus.type] || [];
    const all = focus.type === 'external' || access.members ? await Promise.all(lists.map(list => list.find(matches))) : [];
    const found = all.find(Boolean);
    if (handledFocus.current !== focus.requestId) return;
    setTabParam('trades', all[1] ? 'sales' : 'finished');
    if (found) setHistoryTarget({ kind: focus.type, id: found.id, nonce: focus.requestId });
    else setError(t('transfer.historyUnavailable'));
    onHistoryFocusHandled?.(focus.requestId);
  });
  useEffect(() => {
    if (!historyFocus) return;
    const requestId = historyFocus.requestId ?? `${historyFocus.type}:${historyFocus.id}`;
    if (handledFocus.current === requestId) return;
    handledFocus.current = requestId;
    takeFocus({ ...historyFocus, requestId });
  }, [historyFocus, takeFocus]);

  // The page's own lists show their failures where they are drawn; these two
  // feed the composer. A refusal because trading is off is the opt-in's to explain.
  const usersError = access.canTrade && data.usersError?.body?.code !== 'trades_disabled' ? data.usersError : null;
  const loadError = data.inventoryError || usersError;

  const offer = page === 'offer' ? [...pending.incoming, ...pending.outgoing].find(item => item.id === offerId) : null;
  const { you, them } = openTrades(pending, data.historical.items, me);
  const counts = { open: you.length + them.length };
  const listed = page in LISTS;
  const money = (amount) => costText(amount, locale);
  const { sold } = data;
  // What a row of the page may do.
  const on = {
    look: (id) => go(`offers/${id}`),
    respond,
    start: () => start(),
    tradeWith: (recipient) => start({ recipient }),
    reviewPast: (trade) => setPastTradeModal({ mode: 'review', trade }),
    declinePast: declinePastTrade,
    cancelPast: cancelPastTrade,
    savePerson: (person, name) => (person ? data.renameContact(person, name) : data.addContact(name)),
    removePerson: (person) => run('transfer.external.errContact', async () => {
      const undo = trashUndo(await data.removeContact(person));
      showToast(t('toast.deleted', { name: person.name }), undoToast(undo, { showToast, t, onDone: data.readContacts }));
      if (composer.state.recipient === `contact:${person.id}`) composer.setRecipient('');
    }),
  };

  return (
    <div className="trades-page">
      {listed && (
        <div className="cards-head">
          <div className="cards-title">
            <h2>{t('nav.trades')}</h2>
            <div className="trades-lists" role="group" aria-label={t('nav.trades')}>
              {Object.entries(LISTS).map(([key, label]) => (
                <button key={key} type="button" className="finder-chip" aria-pressed={page === key} onClick={() => go(key)}>
                  {t(label)}{counts[key] > 0 && <span>{formatCount(counts[key])}</span>}
                </button>
              ))}
            </div>
            {page === 'sales' && sold?.sales > 0 && <p>{t(sold.gain < 0 ? 'trades.soldLoss' : 'trades.soldGain', { sold: money(sold.proceeds), gain: money(Math.abs(sold.gain)) })}</p>}
          </div>
          <div className="cards-tools">
            {page === 'sales'
              ? <button type="button" className="btn btn-primary" onClick={() => start({ type: 'sale' })}><Coins size={16} aria-hidden="true" /> {t('trades.recordSale')}</button>
              : <button type="button" className="btn btn-primary" onClick={() => start()}><Plus size={16} aria-hidden="true" /> {t('trades.new')}</button>}
          </div>
        </div>
      )}

      {access.needsOptIn && page !== 'sales' && <TradesOptIn onEnable={enableTrades} busy={enabling} />}
      {(error || loadError) && <div role="alert" className="glass-panel home-panel home-down">{error || apiErrorText(t, loadError.body, 'transfer.errLoad')}</div>}
      {notice?.page === page && <div role="status" className="glass-panel home-panel">{notice.text}</div>}

      {page === 'open' && <OpenTrades data={data} pending={pending} me={me} access={access} busy={saving} on={on} />}
      {page === 'offer' && (
        <OfferPage offer={offer} loading={access.members && !data.transfers.loaded && !data.transfers.error} me={me} access={access} busy={saving}
          onRespond={respond} onCounter={startCounter} locateCard={locateCard} onShowDetails={setDetailItem} />
      )}
      {page === 'new' && (
        <TransferComposer
          composer={composer}
          access={access}
          me={me}
          users={data.users}
          contacts={data.contacts}
          ownItems={ownItems}
          locationOptions={locations}
          setsList={data.sets}
          loading={data.inventoryLoading}
          saving={saving}
          onSubmit={submit}
          onAddContact={name => run('transfer.external.errContact', () => data.addContact(name))}
          onToggleSealedTrade={unit => run('transfer.errAction', () => data.toggleSealedTrade(unit))}
          onShowDetails={setDetailItem}
          locateCard={locateCard}
          onAlready={() => setPastTradeModal({ mode: 'create', with: parseRecipient(composer.state.recipient).id })}
        />
      )}
      {page === 'finished' && <TransferHistory me={me} access={access} transfers={data.transfers} historical={data.historical} external={data.deals} target={historyTarget} />}
      {page === 'sales' && <SalesList list={data.sales} target={historyTarget} />}

      {pastTradeModal && access.canTrade && (
        <HistoricalTradeModal
          mode={pastTradeModal.mode}
          trade={pastTradeModal.trade}
          withUser={pastTradeModal.with}
          user={user}
          users={data.users}
          cards={data.cards}
          onClose={() => setPastTradeModal(null)}
          onCreate={inDialog(async (payload) => {
            await data.recordPastTrade(payload);
            showToast?.(t('historical.submitted'));
            done('open');
          })}
          onConfirm={inDialog(async (tradeId, items) => {
            await data.confirmPastTrade(tradeId, items);
            showToast?.(t('historical.confirmed'));
            onCollectionChanged?.();
          })}
          onReject={inDialog(async (tradeId) => {
            await data.rejectPastTrade(tradeId);
            showToast?.(t('historical.rejected'));
          })}
        />
      )}
      {detailItem && <ItemDetailsModal item={detailItem} onClose={() => setDetailItem(null)} />}
    </div>
  );
}

// Memoized: App re-renders on every toast, and its props here are stable.
export default memo(TradesPage);
