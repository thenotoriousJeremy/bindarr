import LineChart from './LineChart';
import BarChart from './BarChart';
import Donut from './Donut';
import { useT } from '../../utils/i18n';
import { formatPrice } from '../../utils/formatPrice';

// The Dashboard's plots, in their own module so they load after the Dashboard's
// numbers and lists. Each one fills the sized .chart-container its caller wraps
// it in.

// `symbol` is the display currency the values were converted into (useFx).
export function ValueTimeline({ data, symbol }) {
  const { t } = useT();
  return (
    <LineChart
      points={data.map((p, i) => ({ x: i, y: p.value, title: p.date }))}
      label={t('dash.timelineTitle')}
      seriesName={t('dash.portfolioValue')}
      color="var(--type-grass)"
      format={(v) => `${symbol}${formatPrice(v)}`}
      xLabels
    />
  );
}

// What a set is called on its bar; the whole name is in the tooltip.
const setBarLabel = (set) => set.name;

export function SetValueBars({ data, symbol }) {
  const { t } = useT();
  return (
    <BarChart
      items={data.map(set => ({ name: set.name, label: setBarLabel(set), value: set.value }))}
      label={t('dash.valueBySet')}
      color="var(--accent-red)"
      format={(v) => `${symbol}${formatPrice(v)}`}
      horizontal
    />
  );
}

// The type and rarity donuts: the same chart over a different slice, with the
// slice colour read from `colorKey` on each entry.
export function DistributionDonut({ data, colorKey, innerRadius, outerRadius }) {
  const { t } = useT();
  return (
    <Donut
      items={data.map(d => ({ name: d.name, value: d.value, color: d[colorKey] }))}
      label={t('dash.cards')}
      innerRadius={innerRadius}
      outerRadius={outerRadius}
      legend
    />
  );
}
