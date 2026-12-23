// Deck decklist text <-> card list. Export builds standard formats that paste
// into Pokémon TCG Live (ptcgl), MTG Arena (mtga), or a plain generic list, with
// the sideboard as its own section (shared/decklist.mjs writeDecklist).
// parseDeckList is the inverse used by import, so the app round-trips its own
// export (and tolerates lists copied out of those tools): parseDeckLine reads one
// line, and shared/decklist.mjs which part of the deck each line is in.
import { readDecklist, writeDecklist, buylistNeeds, nameSpellings } from '../../../shared/decklist.mjs';
import { riftboundName } from '../../../shared/deckRules.mjs';

export { writeDecklist as buildDeckExport, buylistNeeds };

// A collector number as exporters write it: whatever follows the set code up to
// the next space, as long as it has a digit. "263", "12a", "CON-31" (The List),
// "339★" and "118†" (Scryfall's own variant marks, part of the number).
const NUMBER = String.raw`[^\s*()[\]]*\d[^\s*()[\]]*`;
const XMAGE = new RegExp(String.raw`\[([A-Za-z0-9]{2,6}):(${NUMBER})\]`);
// Lazy name, end-anchored: the LAST "(SET) NUM" is the printing, so a name with
// parentheses of its own ("B.F.M. (Big Furry Monster)") survives. A bare "foil"
// only counts after a printing: Foil is also a card.
const PAREN = new RegExp(String.raw`^(.*?)\s*\(([A-Za-z0-9]{2,6})\)(?:\s+#?(${NUMBER}))?(?:\s+(foil|etched))?$`, 'i');
// PTCGL "name SETCODE number", anchored on BOTH ends so it never eats a name that
// legitimately ends in an uppercase token ("Pikachu V", "Mewtwo GX").
const PTCGL = /^(.+?)\s+([A-Z]{2,4})\s+(\d+[a-zA-Z]?)$/;

// Pull {qty, name} out of one decklist line, plus the printing when the line names
// one: `set`, `number` and `foil` are only present when the line said so.
// "4 Pikachu ex SVI 63", "4 Lightning Bolt (2X2) 117", "2 Pikachu (SVI) #63",
// "1 Sol Ring (C21) 263 *F*", "1 Master Transmuter (PLST) CON-31",
// "4 [M10:146] Lightning Bolt" and "4 Pikachu" all yield the bare card name. The
// marker and the set-prefixed number used to stay stuck to it ("Master
// Transmuter CON-31"), and that matched no card. Same grammar as the backend's
// parseDecklistLine (backend/src/utils/csvMappers.js).
export function parseDeckLine(line) {
  // The longest card name is under 150 characters. Bounding the line bounds the
  // backtracking of the patterns above on a pasted wall of text.
  if (String(line).length > 500) return null;
  const m = String(line).trim().match(/^(\d+)x?\s+(.+)$/i);
  if (!m) return null;
  const qty = parseInt(m[1], 10);
  let rest = m[2];
  let set;
  let number;

  // *F* (foil) and *E* (etched) markers, and any other *TAG*.
  let foil = /\*(?:F|E|foil|etched)\*/i.test(rest);
  rest = rest.replace(/\*[^*\s]*\*/g, ' ');

  const xmage = rest.match(XMAGE);
  if (xmage) {
    [, set, number] = xmage;
    rest = rest.replace(xmage[0], ' ');
  }
  // Archidekt's [Category] and ^Label^ tags name nothing about the card.
  rest = rest.replace(/\[[^\]]*\]|\^[^^]*\^/g, ' ').replace(/\s+/g, ' ').trim();

  if (!set) {
    const paren = rest.match(PAREN);
    const ptcgl = !paren && rest.match(PTCGL);
    if (paren) {
      [, rest, set, number] = paren;
      foil = foil || !!paren[4];
    } else if (ptcgl) {
      [, rest, set, number] = ptcgl;
    }
  }

  const name = rest
    .replace(/\s*#\d+[a-zA-Z]?$/, '')      // "#63"
    .replace(/\s+\d+[a-zA-Z]?$/, '')       // trailing bare collector number
    .trim();
  if (!name) return null;

  const parsed = { qty, name };
  if (set) parsed.set = set.toUpperCase();
  if (number) parsed.number = number;
  if (foil) parsed.foil = true;
  return parsed;
}

// Every card line of a pasted decklist, as parseDeckLine reads it plus the part of
// the deck it is in: `board` ('main', 'side', or null for a Maybeboard card, which
// no part of the deck holds) and `commander`, from its section headings ("//
// SIDEBOARD", "[SIDEBOARD]", "Sideboard", "Commander"...), "SB:" prefixes and
// category tags. The backend reads a list the same way (csvMappers.parseDecklist).
export const parseDeckList = (text) => readDecklist(text, parseDeckLine);

// Which of a name search's results a parsed line means. The search matches names
// by substring ("Island" also finds "Island Sanctuary"), so an exact name beats
// the first hit, and the printing the line names beats both. In Riftbound "A, B"
// and "A - B" are one name, and a plain printing beats a suffixed one.
export function pickDeckLineCard(cards, parsed, game) {
  if (!cards || !cards.length) return null;
  const lower = (s) => String(s || '').toLowerCase();
  const spellings = nameSpellings(parsed?.name, game).map(lower);
  const named = cards.filter(c => spellings.includes(lower(c.name)));
  if (game === 'riftbound' && !named.length) {
    const wanted = riftboundName(parsed?.name);
    const same = cards.filter(c => riftboundName(c.name) === wanted);
    named.push(...same.filter(c => !c.name.endsWith(')')), ...same.filter(c => c.name.endsWith(')')));
  }
  const printing = parsed?.set && parsed?.number
    ? cards.find(c => lower(c.set_id) === lower(parsed.set) && lower(c.number) === lower(parsed.number))
    : null;
  return printing || named[0] || cards[0];
}
