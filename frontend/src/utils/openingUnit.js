// The opened box or pack whose cards are being scanned: set by the Sealed pages, read by
// the scanner, which records what it adds as having come out of it. One at a time, and
// gone when the scanner is done with it or somebody signs out.
import { useSyncExternalStore } from 'react';

let unit = null; // { id, name, game, price }
const listeners = new Set();

export const openingUnit = () => unit;

export function setOpeningUnit(next) {
  if (unit === next) return;
  unit = next;
  listeners.forEach(fn => fn());
}

const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const useOpeningUnit = () => useSyncExternalStore(subscribe, openingUnit, openingUnit);

if (typeof window !== 'undefined') window.addEventListener?.('bindarr_logout', () => setOpeningUnit(null));

// Of the scanner's rows, the copies still to be recorded as out of `unit`: cards of its
// game, saved (a positive id) and not in `seen`, which holds what was there before the
// unit was opened and what has been recorded since.
export const unlinkedCopies = (rows, unit, seen) => (unit ? rows.filter(row => row.card.game === unit.game)
  .flatMap(row => row.ids).filter(id => id > 0 && !seen.has(id)) : []);
