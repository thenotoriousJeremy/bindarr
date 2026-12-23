import { useMemo, useState } from 'react';
import { cardKey } from '../../utils/friendsView';

// Cards chosen for a trade, in the order they were chosen.
export function usePicks(start = []) {
  const [picks, setPicks] = useState(start);
  const keys = useMemo(() => new Set(picks.map(cardKey)), [picks]);
  const toggle = (card) => setPicks(now => (
    now.some(other => cardKey(other) === cardKey(card)) ? now.filter(other => cardKey(other) !== cardKey(card)) : [...now, card]
  ));
  return { picks, keys, toggle, setPicks };
}
