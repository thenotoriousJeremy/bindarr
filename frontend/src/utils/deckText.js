// Deck decklist text <-> card list. Export builds standard formats that paste
// into Pokémon TCG Live (ptcgl), MTG Arena (mtga), or a plain generic list, with
// the sideboard as its own section (shared/decklist.mjs writeDecklist).
// parseDeckList is the inverse used by import, so the app round-trips its own
// export (and tolerates lists copied out of those tools). shared/decklist.mjs reads
// a line, and which part of the deck each one is in.
import { readCardLine, readDecklist, writeDecklist, buylistNeeds } from '../../../shared/decklist.mjs';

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
