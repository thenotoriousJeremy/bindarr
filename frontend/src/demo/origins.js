// Riftbound's first set, Origins: the one set the demo has every card of, so that its page,
// a search and the deck builder show more than the sample collection. origins.json has the
// cards as RiftCodex lists them, with TCGplayer's prices of December 2026; what is the same
// on all of them is added here.
export const ORIGINS = 'riftbound-ogn';

const SAME = { game: 'riftbound', language: 'English', set_id: ORIGINS, set_name: 'Origins', orientation: 'portrait', price_currency: 'USD', price_source: 'tcgcsv' };

export const originsCards = (file) => file.map(card => ({
  ...SAME, color_identity: card.types, price_trend: card.price_normal ?? card.price_holofoil,
  tcgplayer_url: `https://www.tcgplayer.com/product/${card.tcgplayer_product_id}`, ...card,
}));

// The copies the collection has of a card.
export function copiesOf(card, collection) {
  const rows = collection.filter(row => row.card_id === card.id);
  return { rows, count: rows.reduce((n, row) => n + row.quantity, 0) };
}

// The answer to GET /api/set-completion for it, as the server works it out
// (backend/src/utils/setCompletion.js).
export function originsPage(cards, { collection, sets }) {
  const shown = cards.map((card) => {
    const { rows, count } = copiesOf(card, collection);
    const printings = {};
    for (const row of rows) printings[row.printing] = (printings[row.printing] || 0) + row.quantity;
    return { ...card, price: card.price_trend, owned: count, owned_printings: printings, entry_ids: rows.map(row => row.entry_id), wishlisted: false, variants: [] };
  });
  const missing = shown.filter(card => !card.owned);
  const owned = shown.length - missing.length;
  return {
    game: 'riftbound', lang: 'en', set: { ...sets.find(set => set.id === ORIGINS), tcgplayer_set_code: 'OGN' }, stale: false, cards: shown,
    summary: {
      cards: {
        total: shown.length, owned, missing: missing.length, percent: Math.round((owned / shown.length) * 1000) / 10,
        missing_value: { USD: Math.round(missing.reduce((sum, card) => sum + card.price, 0) * 100) / 100 }, unpriced_missing: 0,
      },
      variants: null,
    },
  };
}
