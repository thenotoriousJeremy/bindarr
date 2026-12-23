import { useRef } from 'react';
import { useTabParam, setTabParam } from '../../utils/router';

// What Storage has open, which its address says: /storage is all the places,
// /storage/12 a container, /storage/loose the cards in none. `ours` holds the ids opened
// from here that the list of containers may not have yet (one just made): those are no
// dead link.
export default function useStoragePlace() {
  const param = useTabParam('storage');
  const ours = useRef(new Set());
  const loose = param === 'loose';
  const activeLocationId = param && !loose ? Number(param) : null;
  const setActiveLocationId = (id, { replace = false } = {}) => {
    if (id != null) ours.current.add(Number(id));
    setTabParam('storage', id, { replace });
  };
  const openLoose = ({ replace = false } = {}) => setTabParam('storage', 'loose', { replace });
  return { activeLocationId, setActiveLocationId, loose, openLoose, ours };
}
