import LineChart from './LineChart';
import { useT } from '../../utils/i18n';
import { formatPrice } from '../../utils/formatPrice';

// Home's chart, in its own module so it loads after Home's numbers and lists. It fills the
// sized box its caller wraps it in.

// `symbol` is the display currency the values were converted into (useFx).
export function ValueTimeline({ data, symbol }) {
  const { t } = useT();
  return (
    <LineChart
      points={data.map((p, i) => ({ x: i, y: p.value, title: p.date }))}
      label={t('home.chart')}
      color="var(--accent-blue)"
      format={(v) => `${symbol}${formatPrice(v)}`}
      xLabels
      latest
    />
  );
}
