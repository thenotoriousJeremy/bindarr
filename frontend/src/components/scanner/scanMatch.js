import { localDewarp } from './scanFrame';
import { rankByScore, sameCard } from './scanDecision';
import { displayName, isEnglish, langName } from '../../utils/languages';
import { fetchJson, sendJson } from '../../utils/request';

// From a frame of the camera to the cards it may show: the photo that is sent, and the
// cards behind what the server matched it with (POST /api/scan-match).

// The photo to send. Where the detector knows the card's corners it is the card alone, cut
// out and straightened: about 35 KB for 155, and the server need not find it again. Else it
// is the whole frame, at most `width` wide, and the server looks for the card in it.
export function takePhoto(frame, quad, width, scratch) {
  const card = quad && localDewarp(frame, quad, scratch);
  if (card) return { image: card, cropped: true };
  const scale = Math.min(1, width / frame.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(frame.width * scale);
  canvas.height = Math.round(frame.height * scale);
  canvas.getContext('2d').drawImage(frame, 0, 0, canvas.width, canvas.height);
  return { image: canvas.toDataURL('image/jpeg', 0.85), cropped: false };
}

// The copy a scanned card goes in as. An English card may stand in for one in the language
// that is scanned (below), and is recorded in that; any other card knows its own.
export const copyOf = (card, lang) => ({
  printing: null, condition: 'Near Mint', language: isEnglish(card.language) ? langName(lang) : card.language,
});

// What the question which of these it is is called: by the card's name, where they share it.
export function whichTitle(t, cards) {
  const [name, ...others] = new Set(cards.map(displayName));
  return name && !others.length && cards.length > 1 ? t('scan.which', { name }) : t('scan.whichCard');
}

const ofGame = (game) => (card) => ({ ...card, game: card.game || game });
const ask = async (params) => (await fetchJson(`/api/search?${new URLSearchParams(params)}`)).data.map(ofGame(params.game));

// One candidate as a card: by its set and number and not by its name as well, for the
// catalog has the name of the day it was built.
async function named(candidate, game, lang) {
  const { card, set, number, name } = candidate;
  if (card) return ofGame(game)(card);
  const by = set && number ? { set, number } : name ? { name } : null;
  if (!by) return null;
  const find = async (code) => {
    const found = await ask({ game, lang: code, ...by });
    return (number ? found.find(one => sameCard(one, candidate)) : found[0]) || null;
  };
  const found = await find(lang);
  if (found || lang === 'en') return found;
  // Korean, Japanese and Chinese Pokémon sets are releases of their own, so an English
  // catalog's set is in no other language. The right card in the wrong language is better
  // than none, and says that it is that (LangFallbackNote).
  const english = await find('en');
  return english && { ...english, langFallback: langName(lang) };
}

// The cards of these candidates, in their order. One that cannot be looked up is left out;
// only when that is all of them, for want of an answer, it is an error.
export async function namedCards(candidates, { game, lang }) {
  const answers = await Promise.allSettled(candidates.map(one => named(one, game, lang)));
  const cards = answers.map(a => a.value).filter((card, i, all) => card && all.findIndex(other => other?.id === card.id) === i);
  const failed = answers.find(a => a.status === 'rejected');
  if (!cards.length && failed) throw failed.reason;
  return cards;
}

// Cards by what was typed (`q`), or every printing of a card (`name`), those most like the
// photo first if there is one.
export async function findCards({ game, lang, q, name, photo, signal }) {
  const what = { game, lang, scope: 'internet', ...(name ? { name, prints: '1' } : { q }) };
  const { data } = photo
    ? await sendJson('/api/search', 'POST', { ...what, image: photo.image, cropped: photo.cropped }, { signal })
    : await fetchJson(`/api/search?${new URLSearchParams(what)}`, { signal });
  return rankByScore(data).map(ofGame(game));
}
