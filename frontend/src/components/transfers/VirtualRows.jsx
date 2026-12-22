import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { rowOffsets, rowPieces, visibleRows } from '../../utils/rowWindow';
import { trackCount } from '../../utils/windowing';

// A grid in its own scroller that draws only the rows near what is on screen,
// for the trade pickers: every card you own can be 20,000 tiles. VirtualGrid
// needs rows of one height; these differ, so each drawn row is measured.
//
// renderItem(item, index) returns one element carrying data-index={index}.
// A new `resetKey` (the filters) starts the list from the top again.

const OVERSCAN = 3;
const GUESS = 150; // a row not yet measured, before any has been
const FIRST_VIEW = 400; // the scroller's height before it has one

export default function VirtualRows({ items, keyOf, renderItem, resetKey, label, columns, gap, style }) {
  const scroller = useRef(null);
  const heights = useRef(new Map()); // row's first item -> px
  // What a row not yet drawn is taken to be: the first one measured. An average
  // that moved would move every such row, and the list under the reader with it.
  const estimate = useRef(0);
  const width = useRef(0);
  const [cols, setCols] = useState(1);
  const [view, setView] = useState({ top: 0, height: FIRST_VIEW });
  const [measured, setMeasured] = useState(0);
  const [focus, setFocus] = useState(null);

  const count = items.length;
  const rows = Math.ceil(count / cols);
  const offsets = useMemo(
    () => rowOffsets(rows, row => heights.current.get(keyOf(items[row * cols])), estimate.current || GUESS),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `measured` stands for the refs
    [items, cols, rows, keyOf, measured]
  );
  const range = visibleRows(offsets, view.top, view.height, OVERSCAN);

  // Re-read on every commit (rows come into view, tiles are ticked, widths
  // change), so no dependency list: each update below is made only on a change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !el.offsetParent) return; // a hidden page: nothing to measure
    const drawn = el.querySelectorAll('[data-row]');
    if (!drawn.length) return;
    const nextCols = trackCount(getComputedStyle(drawn[0]).gridTemplateColumns);
    let changed = false;
    if (el.clientWidth !== width.current || nextCols !== cols) {
      width.current = el.clientWidth;
      changed = heights.current.size > 0;
      heights.current.clear();
      estimate.current = 0;
    }
    if (nextCols !== cols) setCols(nextCols);
    else {
      let above = 0; // how much the rows above the view grew
      for (const row of drawn) {
        const index = Number(row.dataset.row);
        const key = keyOf(items[index * cols]);
        const h = row.getBoundingClientRect().height;
        const assumed = heights.current.get(key) || estimate.current || GUESS;
        if (!(h > 0) || (heights.current.has(key) && Math.abs(assumed - h) <= 0.5)) continue;
        if (offsets[index] < el.scrollTop) above += h - assumed;
        heights.current.set(key, h);
        if (!estimate.current) estimate.current = h;
        changed = true;
      }
      // Done here, not left to the browser's scroll anchoring, which iOS lacks.
      if (above) el.scrollTop += above;
    }
    if (changed) setMeasured(n => n + 1);
    if (el.clientHeight && el.clientHeight !== view.height) setView(v => ({ ...v, height: el.clientHeight }));
  });

  // Once a frame while scrolling; the timer covers a page that is not being painted.
  const pending = useRef(null);
  const readScroll = useCallback(() => {
    const run = () => {
      const { frame, timer } = pending.current;
      cancelAnimationFrame(frame); clearTimeout(timer);
      pending.current = null;
      const el = scroller.current;
      if (el) setView(v => (v.top === el.scrollTop ? v : { ...v, top: el.scrollTop }));
    };
    if (!pending.current) pending.current = { frame: requestAnimationFrame(run), timer: setTimeout(run, 100) };
  }, []);
  useEffect(() => () => {
    if (pending.current) { cancelAnimationFrame(pending.current.frame); clearTimeout(pending.current.timer); }
  }, []);

  // Also fires when a hidden page is shown again (0 -> its real size).
  useEffect(() => {
    if (!scroller.current || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setMeasured(n => n + 1));
    observer.observe(scroller.current);
    return () => observer.disconnect();
  }, []);

  const lastReset = useRef(resetKey);
  useLayoutEffect(() => {
    if (lastReset.current === resetKey) return;
    lastReset.current = resetKey;
    if (scroller.current) scroller.current.scrollTop = 0;
    setFocus(null);
    setView(v => ({ ...v, top: 0 }));
  }, [resetKey]);

  const onFocus = (event) => {
    const index = event.target.closest('[data-index]')?.dataset.index;
    if (index != null) setFocus(Number(index));
  };
  const onBlur = (event) => {
    if (event.relatedTarget && !scroller.current.contains(event.relatedTarget)) setFocus(null);
  };

  const focusRow = focus != null && focus < count ? Math.floor(focus / cols) : null;
  return (
    <div ref={scroller} role="list" aria-label={label} onScroll={readScroll} onFocus={onFocus} onBlur={onBlur}
      style={{ overflowY: 'auto', overflowAnchor: 'none', ...style }}>
      {rowPieces(offsets, range, focusRow).map(piece => (piece.row == null ? (
        <div key={`space-${piece.before}`} aria-hidden="true" style={{ height: piece.space }} />
      ) : (
        <div key={keyOf(items[piece.row * cols])} data-row={piece.row} role="presentation"
          style={{ display: 'grid', gridTemplateColumns: columns, columnGap: gap, paddingBottom: gap }}>
          {items.slice(piece.row * cols, (piece.row + 1) * cols).map((item, i) => renderItem(item, piece.row * cols + i))}
        </div>
      )))}
    </div>
  );
}
