import { PackageOpen } from 'lucide-react';
import { offersPrecons } from '../../utils/games';
import { askPrecons } from '../../utils/preconAsk';
import { goToTab, setTabParam } from '../../utils/router';
import { useApi } from '../../utils/useApi';
import { useT } from '../../utils/i18n';

const SHOWN = 4;

// The ready-made decks whose name or set has the words searched for (routes/precons.js),
// above the cards: "blood rites" is a deck before it is anything else. Nothing where
// there are none, or their list can't be read: cards were asked for.
export default function DeckMatches({ game, words }) {
  const { t } = useT();
  const on = game && offersPrecons(game) && words.length > 2;
  const key = on ? `/api/precons?${new URLSearchParams({ q: words, limit: String(SHOWN) })}` : null;
  const { data, refreshing } = useApi(key);
  if (!on || refreshing || !data?.total) return null;
  return (
    <div className="finder-chips">
      <span>{t('precon.found')}</span>
      {data.decks.map(d => (
        <button key={d.fileName} type="button" className="finder-chip" onClick={() => { setTabParam('precons', d.fileName); goToTab('precons'); }}>
          <PackageOpen size={16} aria-hidden="true" /> {d.name}{d.releaseDate && <b>{d.releaseDate.slice(0, 4)}</b>}
        </button>
      ))}
      {data.total > data.decks.length && (
        <button type="button" className="finder-link" onClick={() => { askPrecons(words); goToTab('precons'); }}>{t('precon.seeAll', { count: data.total })}</button>
      )}
    </div>
  );
}
