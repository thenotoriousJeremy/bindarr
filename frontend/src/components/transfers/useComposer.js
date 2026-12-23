import { useState } from 'react';
import { LEGACY_GAME } from '../../utils/games';
import { counterSelections } from '../../utils/transferSelection';
import { itemKey } from '../../utils/transferView';

// What the form for a new trade holds. Kept above the form (TradesPage owns
// it) because an offer's page starts a counter in it and a card's "Propose
// trade" starts an offer in it.
//
//   recipient      'user:<id>' or 'contact:<id>' (utils/transferView parseRecipient);
//                  a sale's buyer, a contact or '' for none
//   offered        your items, { 'card:12': { type, id, quantity } }
//   requested      the member's items, same shape
//   received       what a contact gave you, for a recorded deal
//   countering     the incoming offer being countered, or null
//   game           the one game of what it was started from, or null: opening it
//                  puts the app in that game
//   buyerName      a sale's buyer typed for it, when no contact is chosen
//   salePricing    'total' (saleTotal, split by value) or 'each' (salePrices,
//                  the text typed for each offered item, by its key)
const EMPTY = Object.freeze({
  recipient: '',
  type: 'trade',
  giftDirection: 'given',
  offered: {},
  requested: {},
  received: [],
  message: '',
  countering: null,
  game: null,
  addingContact: false,
  newContactName: '',
  buyerName: '',
  salePricing: 'total',
  saleTotal: '',
  salePrices: {},
});

// The game an offer is about, when all of it is of one.
const gameOfOffer = (transfer) => {
  const games = new Set((transfer.items || []).map(item => item.item_snapshot?.game || LEGACY_GAME));
  return games.size === 1 ? [...games][0] : null;
};

const selection = (item, quantity = 1) => ({ type: item.type, id: item.id, quantity: item.type === 'card' ? quantity : 1 });

export function useComposer() {
  const [state, setState] = useState(EMPTY);
  const patch = (changes) => setState(current => ({ ...current, ...(typeof changes === 'function' ? changes(current) : changes) }));
  const pick = (side) => (item, picked) => patch((current) => {
    const next = { ...current[side] };
    const key = itemKey(item);
    if (picked) next[key] = selection(item, current[side][key]?.quantity || 1);
    else delete next[key];
    return { [side]: next };
  });
  const setQuantity = (side) => (item, quantity) => patch((current) => {
    const key = itemKey(item);
    if (!current[side][key]) return {};
    const value = Math.max(1, Math.min(Number(item.quantity) || 1, Number(quantity) || 1));
    return { [side]: { ...current[side], [key]: { ...current[side][key], quantity: value } } };
  });

  return {
    state,
    patch,
    reset: () => setState(EMPTY),
    // A card's or sealed unit's "Propose trade", or a sealed unit's "Sell one": a trade or
    // a sale of that one copy.
    startOffer: (type, id, game, kind = 'trade') => setState({ ...EMPTY, type: kind, game: game || LEGACY_GAME, offered: { [itemKey({ type, id })]: { type, id, quantity: 1 } } }),
    // An incoming offer answered with one of your own: what they asked of you
    // and still own is offered back, what they offered is asked for.
    startCounter: (transfer, ownItemsByKey) => {
      const selections = counterSelections(transfer, ownItemsByKey);
      setState({
        ...EMPTY,
        recipient: `user:${transfer.proposer_id}`,
        type: 'trade',
        countering: transfer,
        game: gameOfOffer(transfer),
        offered: selections.offered,
        requested: selections.requested,
      });
    },
    // A different recipient starts the other side over: what one member marked
    // for trade means nothing for the next.
    setRecipient: (value) => patch(current => (value === current.recipient
      ? { addingContact: false }
      : {
        recipient: value, requested: {}, received: [], addingContact: false,
        ...(value.startsWith('user:') ? { giftDirection: 'given' } : {}),
      })),
    // trade | sale | fromMe | toMe, the last two a gift. A sale is with a contact or
    // nobody, never a member: choosing it lets a member chosen before go.
    setKind: (kind) => patch(current => ({
      type: kind === 'trade' || kind === 'sale' ? kind : 'gift',
      giftDirection: kind === 'toMe' ? 'received' : 'given',
      ...(kind === 'sale' && current.recipient.startsWith('user:') ? { recipient: '', requested: {} } : {}),
    })),
    // From somebody's name, or "Record a sale": a form of its own, empty but for that.
    begin: (changes) => setState({ ...EMPTY, ...changes }),
    setSalePrice: (key, text) => patch(current => ({ salePrices: { ...current.salePrices, [key]: text } })),
    pickOffered: pick('offered'),
    pickRequested: pick('requested'),
    setOfferedQuantity: setQuantity('offered'),
    setRequestedQuantity: setQuantity('requested'),
    setReceived: (updater) => patch(current => ({ received: typeof updater === 'function' ? updater(current.received) : updater })),
  };
}
