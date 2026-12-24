import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { isBinderType, binderSpread } from '../utils/cardOptions';
import CompartmentView from './CompartmentView';
import { useT } from '../utils/i18n';

// A container to look through and not to change: a binder's pages two at a time, anything
// else a row at a time, drawn with the CompartmentView its owner sees. No callbacks are
// passed on, so there are no rename, capacity or lock controls. Used for a container
// somebody has a link to (SharedContainer) and for a friend's (friends/FriendBox).
//
//   location      { type, sort_order, allow_stacking, page_columns }
//   compartments  [{ id, display_label, capacity }] in order
//   cards         copies with their compartment_id and position
//   artByPage     Map of compartment id to its artwork pockets, if it has any
export default function ContainerPages({ location, compartments, cards, artByPage }) {
  const { t } = useT();
  const [pageIndex, setPageIndex] = useState(0);
  const cardsByCompartment = useMemo(() => {
    const byComp = new Map();
    for (const card of cards) {
      if (card.compartment_id === null || card.compartment_id === undefined) continue;
      if (!byComp.has(card.compartment_id)) byComp.set(card.compartment_id, []);
      byComp.get(card.compartment_id).push(card);
    }
    return byComp;
  }, [cards]);

  if (compartments.length === 0) {
    return <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('loc.noCompartments')}</p>;
  }

  const binder = isBinderType(location.type);
  const pageProps = (compartment) => ({
    compartment,
    cards: cardsByCompartment.get(compartment.id) || [],
    allowStacking: !!location.allow_stacking,
    pageColumns: location.page_columns,
    sortOrder: location.sort_order,
    locationType: location.type,
    artPockets: artByPage?.get(compartment.id) || null,
  });

  // Binders page through a spread at a time; a box shows one row at a time, the
  // same unit the owner's view scrolls through.
  const { leftIdx, rightIdx, spread } = binderSpread(Math.min(pageIndex, compartments.length - 1));
  const left = binder && leftIdx >= 0 ? compartments[leftIdx] : null;
  const right = binder ? compartments[rightIdx] : null;
  const activeRow = compartments[Math.min(pageIndex, compartments.length - 1)];
  const nextIndex = binder ? spread * 2 + 1 : pageIndex + 1;
  const prevIndex = binder ? (spread <= 1 ? 0 : (spread - 1) * 2 - 1) : pageIndex - 1;

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '1rem', background: 'var(--surface-2)', padding: '0.4rem', borderRadius: 'var(--radius-sm)' }}>
        <button
          type="button"
          className="btn btn-secondary btn-icon-only"
          disabled={pageIndex <= 0}
          onClick={() => setPageIndex(Math.max(0, prevIndex))}
          aria-label={t('places.pageBack')} title={t('places.pageBack')}
        >
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
          {(binder ? (right || left) : activeRow)?.display_label}
        </span>
        <button
          type="button"
          className="btn btn-secondary btn-icon-only"
          disabled={nextIndex >= compartments.length}
          onClick={() => setPageIndex(nextIndex)}
          aria-label={t('places.pageOn')} title={t('places.pageOn')}
        >
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>

      {binder ? (
        <div className="binder-page-container">
          <div className="binder-page-left">
            {left && <CompartmentView {...pageProps(left)} />}
          </div>
          <div className="binder-spine" />
          <div className="binder-page-right">
            {right && <CompartmentView {...pageProps(right)} />}
          </div>
        </div>
      ) : (
        activeRow && <CompartmentView {...pageProps(activeRow)} />
      )}
    </>
  );
}
