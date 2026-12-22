import { useCallback, useState } from 'react';
import { useT } from '../../utils/i18n';
import { keyStep } from './chartMath';
import './charts.css';

// What every chart shares: it takes the size of its box, shows the value under
// the pointer or finger, steps between values with the arrow keys, and tells a
// screen reader what it holds.
//
//   count          how many values can be read
//   summary        the chart in words
//   read(i)        { title, value } of one value, as text
//   pick(x, y, s)  the value at a point of the plot, or null
//   anchor(i, s)   { x, y } its tooltip points at
//   children(s, i) the SVG, for size s = { width, height } with value i chosen
export default function ChartFrame({ count, summary, read, pick, anchor, children }) {
  const { t } = useT();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [chosen, setChosen] = useState(null);
  const active = chosen != null && chosen < count ? chosen : null;

  // A callback ref, so the observer follows the element and is let go with it.
  const measure = useCallback((el) => {
    if (!el) return undefined;
    const take = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setSize(s => (s.width === width && s.height === height ? s : { width, height }));
    };
    take();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(take);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const point = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    setChosen(pick(e.clientX - box.left, e.clientY - box.top, size));
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') { setChosen(null); return; }
    const next = keyStep(e.key, active, count);
    if (next == null) return;
    // The arrows are the chart's while it has focus: no scrolling, and no
    // stepping to the next card in a popup around it.
    e.preventDefault();
    e.stopPropagation();
    setChosen(next);
  };

  const tip = active == null || !size.width ? null : { ...read(active), ...anchor(active, size) };
  // Spoken as the value of a slider: the one chosen, else the latest.
  const spoken = count ? read(active ?? count - 1) : null;

  return (
    <div
      ref={measure}
      className="chart"
      // A slider along the values: a screen reader says each as it is chosen,
      // and its own gestures move between them.
      role="slider"
      tabIndex={0}
      aria-label={`${summary} ${t('chart.arrowKeys')}`}
      aria-valuemin={1}
      aria-valuemax={Math.max(1, count)}
      aria-valuenow={(active ?? Math.max(0, count - 1)) + 1}
      aria-valuetext={spoken ? `${spoken.title}: ${spoken.value}` : undefined}
      onPointerDown={point}
      onPointerMove={point}
      // A finger lifted off keeps the value on screen to be read; it goes when
      // something else is touched (blur) or the page is scrolled (cancel).
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') setChosen(null); }}
      onPointerCancel={() => setChosen(null)}
      onBlur={() => setChosen(null)}
      onKeyDown={onKeyDown}
    >
      {size.width > 0 && size.height > 0 && (
        <svg className="chart-svg" width={size.width} height={size.height} aria-hidden="true" focusable="false">
          {children(size, active)}
        </svg>
      )}
      {tip && (
        <div
          className="chart-tip"
          aria-hidden="true"
          style={{
            top: Math.max(0, Math.min(tip.y - 8, size.height) - 48),
            ...(tip.x > size.width / 2 ? { right: Math.max(0, size.width - tip.x + 10) } : { left: Math.max(0, tip.x + 10) }),
          }}
        >
          <span className="chart-tip-title">{tip.title}</span>
          <strong>{tip.value}</strong>
        </div>
      )}
    </div>
  );
}
