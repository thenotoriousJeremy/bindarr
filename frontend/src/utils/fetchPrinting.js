import { fetchJson } from './request.js';

// A card's printing in `language`, with everything known about it. It is also how a
// card known only from its game's list (`incomplete`: a name, a set and a number) gets
// its picture, rarity and prices: ask for the language it already is in.
export async function fetchPrinting(card, language, { signal } = {}) {
  const ask = new URLSearchParams({ lang: language, game: card.game });
  const { data } = await fetchJson(`/api/cards/${encodeURIComponent(card.id)}/printing?${ask}`, { signal });
  return { ...card, ...(data?.id ? data : {}), incomplete: false, language };
}
