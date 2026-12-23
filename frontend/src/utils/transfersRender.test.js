// Render checks for Trades (components/transfers), through Vite's SSR
// loader and react-dom/server as in renderSmoke.test.js: a first paint, no
// effects, no requests. The pages are drawn from the data their props carry,
// so each is rendered with some, in the states that change what it shows:
// trading on, trading off (the opt-in), and a phone in device mode.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

const noop = () => {};
// The server sends trades_enabled as a boolean.
const ME = { id: 1, username: 'ash', role: 'member', nav_tabs: null, trades_enabled: true };
const ON = { members: true, canTrade: true, canDecline: true, needsOptIn: false };
const OFF = { members: true, canTrade: false, canDecline: true, needsOptIn: true };
const DEVICE = { members: false, canTrade: false, canDecline: false, needsOptIn: false };
// Every button's text, in order: what a member can do on what is drawn.
const buttons = (html) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)]
  .map(m => m[1].replace(/<[^>]+>/g, '').replace(/<!-- -->/g, '').trim());

const list = (items, extra = {}) => ({
  items, cursor: null, pages: 1, loaded: true, loading: false, loadingMore: false, error: null,
  refresh: noop, loadMore: noop, find: async () => null, edit: noop, ...extra,
});

const card = (id, extra = {}) => ({
  entry_id: id, card_id: `sv1-${id}`, name: `Card ${id}`, set_name: 'Scarlet & Violet', number: String(id),
  game: 'pokemon', rarity: 'Common', quantity: 2, condition: 'Near Mint', printing: 'Holofoil', language: 'English',
  location_id: null, type: 'card', id, ...extra,
});

const snapshotItem = (id, from, extra = {}) => ({
  id, from_user_id: from, item_type: 'card', source_collection_id: 100 + id, quantity: 1,
  purchase_cost: from === 1 ? 2.5 : null, received_cost: null,
  item_snapshot: { card_id: `sv1-${id}`, name: `Card ${id}`, set_name: 'Base', number: String(id), condition: 'Near Mint', printing: 'Normal' },
  ...extra,
});

const INCOMING = {
  id: 10, proposer_id: 2, proposer_username: 'misty', recipient_id: 1, recipient_username: 'ash',
  transfer_type: 'trade', status: 'pending', created_at: '2026-11-01 10:00:00',
  items: [snapshotItem(1, 2), snapshotItem(2, 1)],
};
const OUTGOING = {
  id: 11, proposer_id: 1, proposer_username: 'ash', recipient_id: 3, recipient_username: 'brock',
  transfer_type: 'gift', status: 'pending', created_at: '2026-11-02 10:00:00', items: [snapshotItem(3, 1)],
};

let renderer;
const load = (path) => renderer.load(path);
const render = (Component, props) => renderer.render(Component, props);

before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

test('the Trades area renders with trading on, off and on a phone', async () => {
  const { default: TradesPage } = await load('/src/components/transfers/TradesPage.jsx');
  const props = { user: ME, showToast: noop, onUpdateUser: noop, deviceMode: false };
  const on = render(TradesPage, props);
  for (const name of ['Open', 'Finished', 'Sales', 'New trade']) assert.ok(buttons(on).includes(name), name);
  assert.doesNotMatch(on, /Turn on trade offers/);
  for (const flag of [false, 0]) {
    const off = render(TradesPage, { ...props, user: { ...ME, trades_enabled: flag } });
    assert.match(off, /Trading with other members is off/);
    assert.ok(buttons(off).includes('Turn on trade offers'));
  }
  assert.doesNotMatch(render(TradesPage, { ...props, user: { ...ME, trades_enabled: 1 } }), /Turn on trade offers/, 'an older 0/1 profile reads the same');
  const phone = render(TradesPage, { ...props, deviceMode: true });
  assert.doesNotMatch(phone, /Turn on trade offers|Waiting for you/, 'no members on a phone');
  assert.match(phone, /No trades open/);
});

const DATA = {
  transfers: list([INCOMING, OUTGOING]), historical: list([]), cards: [card(1, { is_trade: 1, price_trend: 3, price_currency: 'USD' })],
  users: [{ id: 2, username: 'misty', trades: 6 }], contacts: [{ id: 4, name: 'Gary', deals: 1 }], inventoryLoading: false,
};
const PAST = {
  id: 5, creator_id: 2, creator_username: 'misty', recipient_id: 1, recipient_username: 'ash', status: 'pending_confirmation',
  completed_at: '2026-03-01', created_at: '2026-11-02 10:00:00', items: [{ id: 1, from_user_id: 1, card_id: 'x', quantity: 2, item_snapshot: { name: 'Eevee' } }],
};

test('what is open: whose turn it is, what for, the trade binder and people', async () => {
  const { default: OpenTrades } = await load('/src/components/transfers/OpenTrades.jsx');
  const priced = { ...INCOMING, items: [snapshotItem(1, 2, { value: 5, value_currency: 'USD' }), snapshotItem(2, 1, { value: 4.5, value_currency: 'USD' })] };
  const draw = (extra = {}) => render(OpenTrades, { data: DATA, pending: { incoming: [priced], outgoing: [OUTGOING] }, me: 1, access: ON, busy: false, on: {}, ...extra }).replace(/<!-- -->/g, '');
  const html = draw();
  assert.match(html, /misty wants your Card 2/);
  assert.match(html, /For Card 1\. You(&#x27;|')d be \$0\.50 ahead/);
  assert.match(html, /Your gift to brock: Card 3/);
  assert.deepEqual(buttons(html).slice(0, 3), ['Look', 'Your gift to brock: Card 3Sent Nov 2', 'Take it back'], 'your own opens by its words');
  assert.match(html, /2 cards, worth \$6\.00\. Seen by misty\./);
  assert.match(html, /6 trades with you/);
  assert.match(html, /Not on Bindarr · 1 trade with you/);

  const past = { data: { ...DATA, historical: list([PAST, { ...PAST, id: 6, creator_id: 1, recipient_id: 2, recipient_username: 'misty' }]) }, pending: { incoming: [], outgoing: [] } };
  assert.deepEqual(buttons(draw(past)).slice(0, 2), ['Look', 'Take it back']);
  const off = draw({ ...past, access: OFF });
  assert.deepEqual(buttons(off).slice(0, 2), ['Decline record', 'Take it back'], 'confirming needs trading on, saying no does not');
  assert.match(off, /Turn on trade offers to confirm this trade/);
  const refused = draw({ data: { ...DATA, transfers: list([], { loaded: false, error: { body: { code: 'trades_disabled', error: 'x' } } }) } });
  assert.match(refused, /Trading is turned off/);
});

test('an offer: both sides, who is ahead, and every answer while trading is on', async () => {
  const { default: OfferPage } = await load('/src/components/transfers/OfferPage.jsx');
  const draw = (offer, access = ON) => render(OfferPage, { offer, me: 1, access, busy: false, onRespond: noop, onCounter: noop, onShowDetails: noop, locateCard: () => null }).replace(/<!-- -->/g, '');
  const acts = (html) => buttons(html).filter(text => ['Accept', 'Change it', 'Decline', 'Take it back'].includes(text));
  const html = draw(INCOMING);
  assert.match(html, /Offer from misty/);
  assert.deepEqual(acts(html), ['Accept', 'Change it', 'Decline']);
  assert.match(html, /Paid \$2\.50/, 'your own cost, formatted');
  assert.match(html, /2 items have no price/);
  const off = draw(INCOMING, OFF);
  assert.deepEqual(acts(off), ['Decline']);
  assert.match(off, /Turn on trade offers to accept or change this offer/);
  assert.deepEqual(acts(draw(OUTGOING)), ['Take it back']);
  const oneSided = draw({ ...INCOMING, items: [snapshotItem(1, 2)] });
  assert.deepEqual(acts(oneSided), ['Change it', 'Decline'], 'nothing was asked for: it has to be answered');
  const orphan = draw({ ...INCOMING, proposer_id: null, proposer_username: null, proposer_name: 'dawn' });
  assert.match(orphan, /Offer from dawn/);
  assert.deepEqual(acts(orphan), ['Decline'], 'nobody to trade with, but it can be cleared away');
  assert.match(draw(null), /isn(&#x27;|')t open anymore/);
  const slab = draw({ ...OUTGOING, items: [snapshotItem(3, 1, { item_snapshot: { name: 'Charizard', grader: 'PSA', grade: 10, condition: 'Near Mint' } })] });
  assert.match(slab, /PSA 10/);
});

test('history pages each list, and a deleted member keeps their name', async () => {
  const { default: TransferHistory } = await load('/src/components/transfers/TransferHistory.jsx');
  const closed = { ...INCOMING, id: 12, status: 'accepted', proposer_id: null, proposer_username: 'gone', completed_at: '2026-11-03 10:00:00' };
  const trade = {
    id: 5, creator_id: 1, creator_username: 'ash', recipient_id: 2, recipient_username: 'misty', status: 'confirmed',
    completed_at: '2026-03-01', items: [{ id: 1, from_user_id: 1, card_id: 'x', quantity: 2, item_snapshot: { name: 'Eevee' } }],
  };
  const deal = {
    id: 7, contact_name: 'Gary', transaction_type: 'trade', created_at: '2026-11-04 09:00:00',
    items: [{ id: 1, direction: 'given', purchase_cost: 1234.5, item_snapshot: { name: 'Snorlax' } }],
  };
  const html = render(TransferHistory, {
    me: 1, access: ON, target: null,
    transfers: list([closed], { cursor: 'next' }), historical: list([trade], { cursor: 'more' }), external: list([deal], { cursor: 'deeper' }),
  });
  assert.match(html, /Trade with gone/);
  assert.match(html, /Past trade with misty/);
  assert.match(html, /Mar 1, 2026/);
  assert.match(html, /2× Eevee/);
  assert.match(html, /Given: Snorlax/);
  assert.match(html, /\$1,234\.50/);
  assert.equal((html.match(/>Load more</g) || []).length, 3, 'one per list with a page after it');

  const open = render(TransferHistory, { me: 1, access: ON, target: null, transfers: list([]), historical: list([PAST]), external: list([]) });
  assert.doesNotMatch(open, /Past trade with misty/, 'one still to be confirmed is not finished');

  const phone = render(TransferHistory, {
    me: 1, access: DEVICE, target: null,
    transfers: list([]), historical: list([]), external: list([deal]),
  });
  assert.doesNotMatch(phone, /With people on this Bindarr/);
  assert.match(phone, /With people who aren(&#x27;|')t on Bindarr/);
  assert.doesNotMatch(phone, />Load more</);
});

test('the item picker draws its items, filters and deck warning', async () => {
  const { default: ItemPicker } = await load('/src/components/transfers/ItemPicker.jsx');
  const html = render(ItemPicker, {
    idPrefix: 'transfer-offer',
    items: [card(1, { checked_out_qty: 1 }), card(2, { location_id: 4, location_name: 'Blue binder' }), { type: 'sealed', id: 9, product_name: 'Booster Bundle', is_trade: 0 }],
    selected: { 'card:1': { type: 'card', id: 1, quantity: 1 } },
    filters: { query: '', type: 'all', location: '', sort: 'name-asc' },
    onPick: noop, onQuantity: noop, onFiltersChange: noop, onShowDetails: noop, onToggleSealedTrade: noop,
    locationOptions: [{ key: '4', label: 'Blue binder' }], emptyText: 'Nothing',
  });
  assert.match(html, /Selected items/);
  assert.match(html, /1 held by a checked-out deck/);
  assert.match(html, /Blue binder/);
  assert.match(html, /Mark for trade/);
  assert.match(html, /Booster Bundle/);

  // A member's marked slab: its grade in place of the condition, and what no
  // checked-out deck holds as the quantity on offer.
  const marked = render(ItemPicker, {
    idPrefix: 'transfer-request', isRequest: true,
    items: [card(5, { grader: 'PSA', grade: 9, quantity: 3 })],
    selected: {}, filters: { query: '', type: 'all', location: '', sort: 'name-asc' },
    onPick: noop, onQuantity: noop, onFiltersChange: noop, onShowDetails: noop, emptyText: 'Nothing',
  });
  assert.match(marked, /PSA 9/);
  assert.doesNotMatch(marked, /Near Mint/);
  assert.match(marked, /3 available/);
});

test('the composer offers only contacts when trading is off', async () => {
  const { default: TransferComposer } = await load('/src/components/transfers/TransferComposer.jsx');
  const composer = {
    state: { recipient: 'contact:4', type: 'trade', giftDirection: 'given', offered: {}, requested: {}, received: [], message: '', countering: null, addingContact: false, newContactName: '' },
    patch: noop, reset: noop, setRecipient: noop, pickOffered: noop, pickRequested: noop, setOfferedQuantity: noop, setRequestedQuantity: noop, setReceived: noop,
  };
  const props = {
    composer, me: 1, users: [{ id: 2, username: 'misty' }], contacts: [{ id: 4, name: 'Gary' }], ownItems: [card(1)],
    locationOptions: [], setsList: [], loading: false, saving: false,
    onSubmit: noop, onAddContact: async () => null, onToggleSealedTrade: noop, onShowDetails: noop, locateCard: () => null,
  };
  const off = render(TransferComposer, { ...props, access: OFF });
  assert.doesNotMatch(off, /misty/);
  assert.match(off, /Gary/);
  assert.match(off, /You get/);
  assert.doesNotMatch(off, /Mark for trade/);
  const on = render(TransferComposer, { ...props, access: ON, composer: { ...composer, state: { ...composer.state, recipient: 'user:2', type: 'gift' } } });
  assert.match(on, /misty/);
  assert.match(on, /Trade with misty/);
  assert.match(on, /Send to misty/);
});

test('the composer records a sale: to a contact, a typed name or nobody, never a member', async () => {
  const { default: TransferComposer } = await load('/src/components/transfers/TransferComposer.jsx');
  const state = {
    recipient: '', type: 'sale', giftDirection: 'given', offered: { 'card:1': { type: 'card', id: 1, quantity: 1 } }, requested: {}, received: [],
    message: '', countering: null, addingContact: false, newContactName: '',
    buyerName: '', salePricing: 'each', saleTotal: '', salePrices: { 'card:1': '12' },
  };
  const composer = {
    state, patch: noop, reset: noop, setRecipient: noop, setKind: noop, setSalePrice: noop, pickOffered: noop, pickRequested: noop,
    setOfferedQuantity: noop, setRequestedQuantity: noop, setReceived: noop,
  };
  const props = {
    me: 1, users: [{ id: 2, username: 'misty' }], contacts: [{ id: 4, name: 'Gary' }], ownItems: [card(1)], access: ON,
    locationOptions: [], setsList: [], loading: false, saving: false,
    onSubmit: noop, onAddContact: async () => null, onToggleSealedTrade: noop, onShowDetails: noop, locateCard: () => null,
  };
  const submit = (html) => (html.match(/<button type="submit"[^>]*>/) || [''])[0];
  const html = render(TransferComposer, { ...props, composer });
  assert.match(html, /Record a sale/);
  assert.match(html, /Buyer \(optional\)/);
  assert.match(html, /No buyer named/);
  assert.match(html, /Gary/);
  assert.doesNotMatch(html, /misty/, 'a sale is never to a member');
  assert.match(html, /Buyer.{1,6}s name \(optional\)/, 'no contact: a name can be typed');
  assert.doesNotMatch(html, /You get/, 'a sale receives nothing');
  assert.match(html, /aria-label="Price for Card 1"/);
  assert.match(html, /Proceeds \$12\.00 · Cost \$0\.00 · Gain \+\$12\.00/);
  assert.match(html, /1 copy has no price paid/);
  assert.doesNotMatch(submit(html), /disabled/, 'priced: ready to record');
  assert.match(html, /Record sale/);

  const unpriced = render(TransferComposer, { ...props, composer: { ...composer, state: { ...state, salePricing: 'total', salePrices: {} } } });
  assert.match(unpriced, /Sale total/);
  assert.match(unpriced, /Enter one price for all, or a price for each\./);
  assert.match(submit(unpriced), /disabled=""/);

  const toGary = render(TransferComposer, { ...props, composer: { ...composer, state: { ...state, recipient: 'contact:4' } } });
  assert.doesNotMatch(toGary, /Buyer.{1,6}s name/, 'a saved contact is the buyer');
  assert.doesNotMatch(submit(toGary), /disabled/);
});

test('sales: what each fetched, the profit, and what came back', async () => {
  const { default: SalesList } = await load('/src/components/transfers/SalesList.jsx');
  const sold = (id, name, extra) => ({ id, direction: 'given', item_type: 'card', quantity: 1, purchase_cost: 2, sale_price: 12, returned: false, source_collection_id: null, item_snapshot: { card_id: name, name }, ...extra });
  const sale = { id: 9, contact_name: '', transaction_type: 'sale', created_at: '2026-11-04 09:00:00', items: [
    sold(1, 'Snorlax'), sold(2, 'Snorlax'), sold(3, 'Eevee', { purchase_cost: null, sale_price: 5.5 }), sold(4, 'Ditto', { returned: true }),
  ] };
  const html = render(SalesList, { list: list([sale, { ...sale, id: 10, contact_name: 'Card Shop' }], { cursor: 'more' }), target: null });
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].slice(1).map(m => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].slice(2).map(cell => cell[1].replace(/<[^>]+>/g, '')));
  assert.equal(rows.length, 6);
  assert.deepEqual(rows[0], ['–', '$24.00', '$4.00', '+$20.00'], 'two copies of one thing are one row');
  assert.deepEqual(rows[1], ['–', '$5.50', '–', '+$5.50'], 'no price paid');
  assert.deepEqual(rows[5], ['Card Shop', '$12.00', '$2.00', '–'], 'brought back: no profit');
  assert.match(html, /2× Snorlax/);
  assert.match(html, /Brought back, so not counted/);
  assert.match(html, />Load more</);
  assert.match(render(SalesList, { list: list([]), target: null }), /Nothing sold yet/);
});

test('the past-trade dialog renders to record and to review', async () => {
  const { default: HistoricalTradeModal } = await load('/src/components/transfers/HistoricalTradeModal.jsx');
  const common = { user: ME, users: [{ id: 2, username: 'misty' }], cards: [card(1)], onClose: noop, onCreate: noop, onConfirm: noop, onReject: noop };
  const create = render(HistoricalTradeModal, { ...common, mode: 'create' });
  assert.match(create, /class="modal-overlay"/);
  assert.match(create, /Send for confirmation/);
  const review = render(HistoricalTradeModal, {
    ...common,
    mode: 'review',
    trade: {
      id: 3, creator_id: 2, creator_username: 'misty', recipient_id: 1, recipient_username: 'ash', completed_at: '2026-03-01',
      items: [{ id: 1, from_user_id: 2, card_id: 'sv1-1', quantity: 1, item_snapshot: { name: 'Card 1' } }],
    },
  });
  assert.match(review, /Confirm trade with misty/);
  assert.match(review, /Trade date: Mar 1, 2026/);
  assert.match(review, /2 copies · Near Mint · Not put away/);
});

test('a sealed unit that came as a gift, from a member or from outside, says so in its details', async () => {
  const { default: ItemDetailsModal } = await load('/src/components/transfers/ItemDetailsModal.jsx');
  const unit = { type: 'sealed', id: 9, product_name: 'Booster Bundle', game: 'pokemon', acquired_transfer_type: null, acquired_transfer_partner: null, acquired_external_transaction_type: null, acquired_external_contact: null };
  const html = render(ItemDetailsModal, { item: { ...unit, acquired_transfer_type: 'gift', acquired_transfer_partner: 'Misty' }, onClose: noop });
  assert.match(html, /Received as a gift from Misty/);
  const outside = render(ItemDetailsModal, { item: { ...unit, acquired_external_transaction_type: 'trade', acquired_external_contact: 'Gary' }, onClose: noop });
  assert.match(outside, /Received in a trade with Gary, outside Bindarr/);
  assert.doesNotMatch(render(ItemDetailsModal, { item: unit, onClose: noop }), /Acquired/);
});

test('Settings carries the trade-offers switch next to sharing', async () => {
  const { default: Settings } = await load('/src/components/Settings.jsx');
  const props = { onUpdateUser: noop, showToast: noop, onLeaveDevice: noop, onDataChanged: noop };
  const tradesSwitch = (html) => (html.match(/<input[^>]*aria-label="Let other members send me trade offers"[^>]*>/) || [''])[0];
  // The server's boolean, and the 0/1 an older stored profile may hold.
  for (const flag of [true, 1]) {
    const on = tradesSwitch(render(Settings, { ...props, user: { ...ME, trades_enabled: flag } }));
    assert.match(on, /type="checkbox"/);
    assert.match(on, /checked=""/);
  }
  for (const flag of [false, 0, undefined]) {
    const off = tradesSwitch(render(Settings, { ...props, user: { ...ME, trades_enabled: flag } }));
    assert.ok(off, 'there whether on or off');
    assert.doesNotMatch(off, /checked=""/);
  }
});

test('a picker over thousands of copies draws a screenful and says how many there are', async () => {
  const { default: ItemPicker } = await load('/src/components/transfers/ItemPicker.jsx');
  const items = Array.from({ length: 5000 }, (_, i) => card(i + 1));
  const html = render(ItemPicker, {
    idPrefix: 'offer', items, selected: { 'card:4999': { type: 'card', id: 4999, quantity: 1 } },
    onPick: noop, onQuantity: noop, onFiltersChange: noop, onShowDetails: noop,
    filters: { query: '', type: 'all', location: '', sort: 'name-asc' },
  });
  const tiles = html.match(/<article /g).length;
  assert.ok(tiles > 0 && tiles < 20, `${tiles} tiles drawn`);
  assert.match(html, /aria-label="5,000 items shown"/);
  assert.match(html, /aria-setsize="5000" aria-posinset="1"/);
  assert.match(html, /1 selected/);
  assert.match(html, /Card 4999/, 'a ticked item out of view is still in the selected strip');
});
