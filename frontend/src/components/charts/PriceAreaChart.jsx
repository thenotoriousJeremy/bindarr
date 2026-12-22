import LineChart from './LineChart';
import { useFx } from '../../utils/useFx';
import { useT } from '../../utils/i18n';

// The drawing half of PriceHistoryChart, in its own module so it is fetched when
// a chart is first drawn rather than with every view that can open a card.
export default function PriceAreaChart({ data, currency }) {
  const { t, locale } = useT();
  const { show } = useFx();
  return (
    <LineChart
      points={data.map(d => ({ x: d.ts, y: d.price, title: new Date(d.ts).toLocaleDateString(locale) }))}
      label={t('priceHistory.title')}
      seriesName={t('priceHistory.market')}
      color="var(--accent-yellow)"
      format={(v) => show(v, currency).text}
    />
  );
}
