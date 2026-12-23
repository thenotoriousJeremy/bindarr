// Deck decklist text <-> card list. Export builds standard formats that paste
// into Pokémon TCG Live (ptcgl), MTG Arena (mtga), or a plain generic list, with
// the sideboard as its own section (shared/decklist.mjs writeDecklist).
// parseDeckList is the inverse used by import, so the app round-trips its own
// export (and tolerates lists copied out of those tools). shared/decklist.mjs reads
// a line, and which part of the deck each one is in.
import { readCardLine, readDecklist, writeDecklist, buylistNeeds, nameSpellings } from '../../../shared/decklist.mjs';
import { riftboundName } from '../../../shared/deckRules.mjs';

export { writeDecklist as buildDeckExport, buylistNeeds };

// One line of a decklist as { qty, name }, plus the printing when the line names
// one: `set`, `number` and `foil` are only present when the line said so.
export function parseDeckLine(line) {
  const card = readCardLine(line);
  if (!card) return null;
  return {
    qty: card.quantity, name: card.name,
    ...(card.set ? { set: card.set.toUpperCase() } : {}), ...(card.number ? { number: card.number } : {}), ...(card.foil ? { foil: true } : {}),
  };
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
