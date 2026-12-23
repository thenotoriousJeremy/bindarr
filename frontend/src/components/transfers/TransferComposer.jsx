import { useMemo, useState } from 'react';
import { ArrowLeft, ArrowLeftRight, Coins, Gift, RefreshCw } from 'lucide-react';
import { apiErrorText } from '../../utils/apiError';
import { useCurrentGame } from '../../utils/currentGame';
import { currencySymbol } from '../../utils/formatPrice';
import { useT } from '../../utils/i18n';
import { fetchJson } from '../../utils/request';
import { navigateUp } from '../../utils/router';
import { weigh } from '../../utils/tradeView';
import { useFx } from '../../utils/useFx';
import { readAmount } from '../../utils/sale';
import { useApi } from '../../utils/useApi';
import {
  DEFAULT_PICKER_FILTERS, composerReady, composerSaleRequest, counterOfferedItems, itemKey, itemLabel, otherParty, parseRecipient,
  requestOptions, sameUser,
} from '../../utils/transferView';
import { SalePricingMode, SaleSummary } from '../SaleFields';
import { ExternalReceivedItems } from './ExternalDeals';
import ItemPicker from './ItemPicker';
import TransferField from './TransferField';
import { Balance, TradeSide } from './parts';
import { TransferItemRow } from './TransferCard';

const ADD_CONTACT = '__add_external_contact__';
const hint = { color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0 0 0.5rem' };

// A new trade: an offer or a counter to a member, a swap or a gift written down with
// somebody outside Bindarr, or a sale. Who with and what kind, then both sides with what
// they come to. Its state is `composer` (useComposer), owned above it; this draws it and
// keeps only the pickers' filters. `onAlready` writes down a trade with a member that has
// happened (HistoricalTradeModal).
export default function TransferComposer({
  composer,
  access,
  me,
  users,
  contacts,
  ownItems,
  locationOptions,
  setsList,
  loading,
  saving,
  onSubmit,
  onAddContact,
  onToggleSealedTrade,
  onShowDetails,
  locateCard,
  onAlready,
}) {
  const { t } = useT();
  const game = useCurrentGame();
  const { fx, currency } = useFx();
  const { state } = composer;
  const [offerFilters, setOfferFilters] = useState(DEFAULT_PICKER_FILTERS);
  const [requestFilters, setRequestFilters] = useState(DEFAULT_PICKER_FILTERS);
  const recipient = parseRecipient(state.recipient);
  const isExternal = recipient.kind === 'contact';
  const memberId = recipient.kind === 'user' && access.canTrade ? recipient.id : null;
  const countering = state.countering;
  // A sale: copies given for money, to a contact, a name typed for it, or nobody.
  const isSale = !countering && state.type === 'sale';
  const asksForItems = !isExternal && !isSale && access.canTrade && (countering || state.type === 'trade');

  // What the chosen member marked for trade: the request side's choices. The
  // answer carries whose it is: useApi keeps the last member's answer on screen
  // while the next one's loads, and those are not this member's to ask for.
  const markedUrl = memberId ? `/api/transfers/marked/${encodeURIComponent(memberId)}` : null;
  const markedQuery = useApi(markedUrl, async ({ signal }) => ({ ...(await fetchJson(markedUrl, { signal })).data, memberId }));
  const marked = memberId && markedQuery.data?.memberId === memberId ? markedQuery.data : null;
  const markedLoading = Boolean(memberId) && !marked && !markedQuery.error;
  const options = useMemo(
    () => requestOptions(marked, counterOfferedItems(countering, me)),
    [marked, countering, me]
  );

  const offered = Object.values(state.offered);
  const requested = Object.values(state.requested);
  const ready = composerReady({
    recipient: state.recipient,
    type: state.type,
    giftDirection: state.giftDirection,
    offered: offered.length,
    requested: requested.length,
    received: state.received.length,
    countering: Boolean(countering),
    priced: isSale && composerSaleRequest(state) != null,
  });
  const showsGiven = isSale || Boolean(memberId) || countering || state.type === 'trade' || state.giftDirection === 'given';
  const showsReceived = !isSale && !asksForItems && !memberId && (state.type === 'trade' || state.giftDirection === 'received');
  const originalOffered = countering ? countering.items.filter(item => !sameUser(item.from_user_id, me)) : [];
  const originalRequested = countering ? countering.items.filter(item => sameUser(item.from_user_id, me)) : [];
  const counterParty = countering ? otherParty(countering, me).name : null;

  const addContact = async () => {
    const name = state.newContactName.trim();
    if (!name) return;
    const contact = await onAddContact(name);
    if (contact) composer.patch({ recipient: `contact:${contact.id}`, requested: {}, received: [], newContactName: '', addingContact: false });
  };

  // What was chosen on each side, with what is known of it.
  const chosen = (items, selected) => items.flatMap((item) => {
    const pick = selected[itemKey(item)];
    return pick ? [{ ...item, quantity: pick.quantity }] : [];
  });
  const sum = weigh({
    give: showsGiven ? chosen(ownItems, state.offered) : [],
    get: asksForItems ? chosen(options, state.requested) : showsReceived ? state.received : [],
  }, currency, fx);

  const member = memberId && users.find(other => String(other.id) === String(memberId));
  const name = countering ? counterParty || t('transfer.unknownUser')
    : member?.username || (isExternal && contacts.find(contact => String(contact.id) === String(recipient.id))?.name) || null;
  const kind = state.type === 'gift' ? (isExternal || !name) && state.giftDirection === 'received' ? 'toMe' : 'fromMe' : state.type;
  // Only somebody outside Bindarr can be said to have given something: a member offers it.
  const kinds = [['trade', ArrowLeftRight, 'trades.swap'], ['fromMe', Gift, 'trades.giftFromMe'], !memberId && ['toMe', Gift, 'trades.giftToMe'], ['sale', Coins, 'sale.type']].filter(Boolean);
  const pickKind = (key) => composer.setKind(key);
  const title = countering ? t('transfer.countering', { user: name })
    : isSale ? t('sale.formTitle')
      : name ? t('trades.tradeWith', { name }) : t('trades.new');
  const toMember = !isSale && !isExternal && access.canTrade;

  return (
    <form className="trade-form" onSubmit={(event) => { event.preventDefault(); if (ready) onSubmit(); }}>
      <button type="button" className="finder-link sets-back" onClick={() => navigateUp('/trades')}><ArrowLeft size={16} aria-hidden="true" /> {t('nav.trades')}</button>
      <div className="cards-head">
        <div className="cards-title">
          <h2>{title}</h2>
          {!countering && <p>{t(isSale ? 'sale.formSubtitle' : toMember ? 'trades.asOffer' : 'trades.asRecord')}</p>}
        </div>
        {countering && <div className="cards-tools"><button type="button" className="btn btn-secondary" onClick={() => { composer.reset(); navigateUp('/trades'); }}>{t('common.cancel')}</button></div>}
      </div>
      {countering && (
        <details className="glass-panel home-panel trade-original">
          <summary>{t('trades.theirOffer', { name })}</summary>
          <div className="trade-sides">
            <div>
              <b>{t('transfer.originallyOffered')}</b>
              {originalOffered.map(item => (
                <TransferItemRow key={`original-offer-${item.id}`} item={item} me={me} location={locateCard(item)} showCost={false} />
              ))}
            </div>
            <div>
              <b>{t('transfer.originallyRequested')}</b>
              {originalRequested.length ? originalRequested.map(item => (
                <TransferItemRow key={`original-request-${item.id}`} item={item} me={me} location={locateCard(item)} showCost={false} />
              )) : <p className="home-note">{t('transfer.noOriginalRequest')}</p>}
            </div>
          </div>
        </details>
      )}
      {!countering && (
        <div className="glass-panel home-panel trade-who">
          <TransferField id="transfer-recipient" label={isSale ? t('sale.buyer') : t('trades.withWhom')}>
            <select
              id="transfer-recipient"
              className="select-control"
              value={state.recipient}
              onChange={(event) => {
                if (event.target.value === ADD_CONTACT) composer.patch({ addingContact: true });
                else composer.setRecipient(event.target.value);
              }}
              required={!isSale}
            >
              <option value="">{isSale ? t('sale.noBuyer') : t('trades.choosePerson')}</option>
              {access.canTrade && !isSale && users.length > 0 && (
                <optgroup label={t('trades.here')}>
                  {users.map(other => <option key={other.id} value={`user:${other.id}`}>{[other.username, other.for_trade > 0 && t('trades.binderCount', { count: other.for_trade })].filter(Boolean).join(' · ')}</option>)}
                </optgroup>
              )}
              <optgroup label={t('trades.outside')}>
                {contacts.map(contact => <option key={contact.id} value={`contact:${contact.id}`}>{contact.name}</option>)}
                <option value={ADD_CONTACT}>{t('trades.someoneElse')}</option>
              </optgroup>
            </select>
          </TransferField>
          {state.addingContact && (
            <div className="trade-newperson">
              <input
                className="input-control"
                value={state.newContactName}
                maxLength={100}
                placeholder={t('trades.personName')}
                aria-label={t('trades.personName')}
                onChange={event => composer.patch({ newContactName: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    addContact();
                  }
                }}
              />
              <button type="button" className="btn btn-secondary" disabled={saving || !state.newContactName.trim()} onClick={addContact}>{t('trades.addPerson')}</button>
            </div>
          )}
          {/* Without a saved contact, the buyer can still be named for this sale. */}
          {isSale && !isExternal && !state.addingContact && (
            <TransferField id="transfer-buyer-name" label={t('sale.buyerName')}>
              <input id="transfer-buyer-name" className="input-control" value={state.buyerName} maxLength={100}
                onChange={event => composer.patch({ buyerName: event.target.value })} />
            </TransferField>
          )}
          <div className="trade-kinds" role="group" aria-label={t('trades.kind')}>
            {kinds.map(([key, Icon, label]) => (
              <button key={key} type="button" className="finder-chip" aria-pressed={kind === key} onClick={() => pickKind(key)}><Icon size={15} aria-hidden="true" /> {t(label)}</button>
            ))}
          </div>
          {memberId && !isSale && <p className="home-note">{t('trades.alreadyHint')} <button type="button" className="finder-link" onClick={onAlready}>{t('trades.already')}</button></p>}
        </div>
      )}

      <div className="trade-sides">
        {showsGiven && (
          <TradeSide title={isSale ? t('sale.itemsSold') : t('trades.give')} side={sum.give}>
            <ItemPicker
              idPrefix="transfer-offer"
              items={ownItems}
              selected={state.offered}
              onPick={composer.pickOffered}
              onQuantity={composer.setOfferedQuantity}
              filters={offerFilters}
              onFiltersChange={setOfferFilters}
              locationOptions={locationOptions}
              setsList={setsList}
              searchText={t('trades.searchMine')}
              emptyText={loading ? t('common.loading') : t('transfer.noInventory')}
              onShowDetails={onShowDetails}
              onToggleSealedTrade={access.canTrade ? onToggleSealedTrade : null}
              sealedTradeBusy={saving}
            />
          </TradeSide>
        )}
        {asksForItems && (
          <TradeSide title={t('trades.get')} side={sum.get}>
            {memberId && !marked && markedQuery.error && <p role="alert" className="home-down">{apiErrorText(t, markedQuery.error.body, 'transfer.errLoad')}</p>}
            {!memberId ? <p className="home-note">{t('trades.chooseFirst')}</p> : (
              <>
                <ItemPicker
                  idPrefix="transfer-request"
                  items={options}
                  selected={state.requested}
                  onPick={composer.pickRequested}
                  onQuantity={composer.setRequestedQuantity}
                  filters={requestFilters}
                  onFiltersChange={setRequestFilters}
                  isRequest
                  setsList={setsList}
                  searchText={t('trades.searchTheirs', { name })}
                  emptyText={markedLoading ? t('common.loading') : t('trades.noneMarked', { name })}
                  onShowDetails={onShowDetails}
                />
                {!countering && !requested.length && <p className="home-note">{t('trades.mayBeEmpty', { name })}</p>}
              </>
            )}
          </TradeSide>
        )}
        {showsReceived && (
          <TradeSide title={t('trades.get')} side={sum.get}>
            <ExternalReceivedItems key={game} items={state.received} onItemsChange={composer.setReceived} currency={currency} disabled={saving || loading} />
          </TradeSide>
        )}
      </div>

      {isSale && <div className="glass-panel home-panel"><SalePricing composer={composer} offered={offered} ownItems={ownItems} saving={saving} ready={ready} /></div>}

      <div className="glass-panel trade-foot">
        {(countering || state.type === 'trade') && (sum.give.total > 0 || sum.get.total > 0) && <Balance sum={sum} name={name} />}
        <TransferField id="transfer-message" label={t('transfer.message')}>
          <textarea id="transfer-message" className="input-control" value={state.message} maxLength={1000} rows={2}
            onChange={event => composer.patch({ message: event.target.value })} placeholder={t(toMember ? 'trades.messageTo' : 'trades.noteFor')} />
        </TransferField>
        <div className="trade-acts">
          <button type="submit" className="btn btn-primary" disabled={saving || loading || !ready}>
            {saving ? <RefreshCw size={15} className="spin-animation" /> : isSale ? <Coins size={15} /> : state.type === 'gift' ? <Gift size={15} /> : <ArrowLeftRight size={15} />}
            {' '}{saving && !toMember ? t('sale.saving') : isSale ? t('sale.save') : !toMember ? t('trades.writeDown') : name ? t('trades.sendTo', { name }) : t('trades.send')}
          </button>
        </div>
      </div>
    </form>
  );
}

// A sale's price: one total, split across what was sold by what each is worth when
// it is recorded, or a price for each item (each copy's, for an item of several).
// Below, what it adds up to against what the items cost (a card's price paid, a
// sealed unit's purchase price). Amounts are typed in the display currency.
function SalePricing({ composer, offered, ownItems, saving, ready }) {
  const { t } = useT();
  const { state } = composer;
  const symbol = currencySymbol();
  const byKey = useMemo(() => new Map(ownItems.map(item => [itemKey(item), item])), [ownItems]);
  const each = state.salePricing === 'each';
  const lines = offered.map((selection) => {
    const key = itemKey(selection);
    const item = byKey.get(key) || {};
    return {
      key,
      name: itemLabel(item) || t('transfer.unknownItem'),
      copies: selection.quantity || 1,
      cost: selection.type === 'card' ? item.purchase_price : item.unit_price,
      price: each ? readAmount(state.salePrices[key]) : null,
    };
  });
  const total = readAmount(state.saleTotal);
  const priced = each ? lines.some(line => line.price != null) : total != null;

  return (
    <section aria-label={t('sale.pricing')} style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
      <h4 style={{ color: 'var(--text-strong)', margin: 0 }}>{t('sale.pricing')}</h4>
      <SalePricingMode value={state.salePricing} onChange={mode => composer.patch({ salePricing: mode })} disabled={saving} />
      {!each && (
        <TransferField id="transfer-sale-total" label={t('sale.total')}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
            <span aria-hidden="true" style={{ color: 'var(--text-secondary)' }}>{symbol}</span>
            <input id="transfer-sale-total" className="input-control" type="number" inputMode="decimal" min="0" step="0.01"
              value={state.saleTotal} onChange={event => composer.patch({ saleTotal: event.target.value })}
              style={{ maxWidth: '12rem' }} />
          </div>
          <p style={{ ...hint, margin: '0.35rem 0 0' }}>{t('sale.totalHint')}</p>
        </TransferField>
      )}
      {each && lines.length > 0 && (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          {lines.map(line => (
            <li key={line.key} className="glass-panel" style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', padding: '0.5rem' }}>
              <span style={{ flex: 1, minWidth: 0, color: 'var(--text-strong)', fontSize: '0.82rem', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {line.copies > 1 ? `${line.copies}× ${line.name}` : line.name}
              </span>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', margin: 0, color: 'var(--text-secondary)', fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
                {line.copies > 1 ? t('sale.priceEach') : null}
                <span aria-hidden="true">{symbol}</span>
                <input
                  className="input-control"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={state.salePrices[line.key] ?? ''}
                  aria-label={t('sale.priceFor', { item: line.name })}
                  onChange={event => composer.setSalePrice(line.key, event.target.value)}
                  style={{ width: '6.5rem', padding: '0.45rem 0.55rem' }}
                />
              </label>
            </li>
          ))}
        </ul>
      )}
      {lines.length > 0 && priced && <SaleSummary lines={lines} total={each ? null : total} />}
      {lines.length > 0 && !ready && <p style={{ ...hint, margin: 0 }}>{t('sale.needsPrice')}</p>}
    </section>
  );
}
