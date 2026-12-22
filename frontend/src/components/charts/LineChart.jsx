import { useId } from 'react';
import { useT } from '../../utils/i18n';
import ChartFrame from './ChartFrame';
import { labelIndexes, linear, nearestIndex, niceTicks, textWidth } from './chartMath';

// One series as a line with a light wash under it. The value axis follows the
// values rather than starting at zero, so ordinary movement shows.
//
// points: [{ x, y, title }], x ascending. `format` writes a value. `xLabels`
// writes each point's title along the bottom, as many as fit.
export default function LineChart({ points, label, seriesName, color, format, xLabels = false }) {
  const { t } = useT();
  const gradient = `line-wash-${useId()}`;
  const ys = points.map(p => p.y);
  const low = Math.min(...ys);
  const high = Math.max(...ys);

  const layout = ({ width, height }) => {
    const ticks = niceTicks(low, high, height < 140 ? 4 : 5);
    const left = Math.ceil(Math.max(...ticks.map(v => textWidth(format(v))))) + 10;
    const bottom = xLabels ? 24 : 6;
    const x = linear(points[0]?.x, points[points.length - 1]?.x, left, width - 8);
    const y = linear(ticks[0], ticks[ticks.length - 1], height - bottom, 8);
    return { ticks, left, bottom, x, y, xs: points.map(p => x(p.x)) };
  };

  const summary = points.length ? t('chart.lineSummary', {
    label,
    start: points[0].title,
    first: format(points[0].y),
    end: points[points.length - 1].title,
    last: format(points[points.length - 1].y),
    low: format(low),
    high: format(high),
  }) : label;

  return (
    <ChartFrame
      count={points.length}
      summary={summary}
      read={(i) => ({ title: points[i].title, value: seriesName ? `${seriesName}: ${format(points[i].y)}` : format(points[i].y) })}
      pick={(x, _y, size) => (points.length ? nearestIndex(layout(size).xs, x) : null)}
      anchor={(i, size) => { const l = layout(size); return { x: l.xs[i], y: l.y(points[i].y) }; }}
    >
      {(size, active) => {
        if (!points.length) return null;
        const { ticks, left, bottom, y, xs } = layout(size);
        const line = points.map((p, i) => `${i ? 'L' : 'M'} ${xs[i].toFixed(1)} ${y(p.y).toFixed(1)}`).join(' ');
        const floor = size.height - bottom;
        const labelled = xLabels
          ? labelIndexes(points.length, size.width - left, Math.max(...points.map(p => textWidth(p.title))) + 16)
          : [];
        return (
          <>
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" style={{ stopColor: color, stopOpacity: 0.28 }} />
                <stop offset="1" style={{ stopColor: color, stopOpacity: 0 }} />
              </linearGradient>
            </defs>
            {ticks.map(v => (
              <g key={v}>
                <line className="chart-grid" x1={left} x2={size.width - 8} y1={y(v)} y2={y(v)} />
                <text x={left - 8} y={y(v)} textAnchor="end" dominantBaseline="middle">{format(v)}</text>
              </g>
            ))}
            <path d={`${line} L ${xs[xs.length - 1].toFixed(1)} ${floor} L ${xs[0].toFixed(1)} ${floor} Z`} fill={`url(#${gradient})`} />
            <path d={line} fill="none" style={{ stroke: color }} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            {labelled.map(i => {
              // The end labels sit inside the plot instead of over its edges.
              const half = textWidth(points[i].title) / 2;
              const anchor = xs[i] + half > size.width ? 'end' : xs[i] - half < left ? 'start' : 'middle';
              return <text key={i} x={xs[i]} y={size.height - 6} textAnchor={anchor}>{points[i].title}</text>;
            })}
            {active != null && (
              <>
                <line className="chart-cursor" x1={xs[active]} x2={xs[active]} y1={8} y2={floor} />
                <circle className="chart-dot" cx={xs[active]} cy={y(points[active].y)} r="5" style={{ fill: color }} />
              </>
            )}
          </>
        );
      }}
    </ChartFrame>
  );
}
