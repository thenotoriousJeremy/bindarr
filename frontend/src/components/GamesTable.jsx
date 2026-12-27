import { gameLabel, showsWorth } from '../utils/games';
import { priceText } from '../utils/formatPrice';
import { switchGame } from '../utils/switchGame';
import { formatCount } from '../utils/translate';
import { useT } from '../utils/i18n';

// The games beside each other, on Home in All games: what the collection has of
// each (`games` and `currency` as GET /api/stats/games sends them; with no currency the
// prices cannot be put side by side). A row puts the app in that game. A phone has no
// room for the columns: there the counts stand under the name and the change under what
// it is worth.
export default function GamesTable({ games, currency }) {
  const { t } = useT();
  const most = Math.max(...games.map(g => g.value || 0));
  const unpriced = (row) => row.value == null || !showsWorth(row.game, row.value);
  const change = (row) => {
    const { change: moved } = row;
    if (moved == null || unpriced(row)) return '—';
    return <span className={moved > 0 ? 'games-up' : moved < 0 ? 'games-down' : undefined}>{moved > 0 ? '+' : moved < 0 ? '−' : ''}{priceText(Math.abs(moved), currency)}</span>;
  };
  return (
    <div className="glass-panel games-panel">
      <table className="games-table" aria-label={t('dash.byGame')}>
        <thead>
          <tr>
            <th scope="col">{t('dash.game')}</th>
            <td className="games-wide" />
            <th scope="col">{t('dash.value')}</th>
            <th scope="col" className="games-wide">{t('dash.last30')}</th>
            <th scope="col" className="games-wide">{t('nav.cards')}</th>
            <th scope="col" className="games-wide">{t('cards.unsorted')}</th>
          </tr>
        </thead>
        <tbody>
          {games.map(row => (
            // The whole row can be pressed; its button is what a keyboard reaches.
            <tr key={row.game} onClick={() => switchGame(row.game)}>
              <th scope="row">
                <button type="button" className="games-name">
                  <span className="game-tile" data-game={row.game} aria-hidden="true">{gameLabel(row.game, true)[0]}</span>
                  <span>
                    {gameLabel(row.game)}
                    <small className="games-narrow">
                      {t('cards.nCards', { count: row.cards })}{row.unsorted > 0 && <> · {t('finder.place.loose', { count: row.unsorted })}</>}
                    </small>
                  </span>
                </button>
              </th>
              <td className="games-wide">
                {row.value > 0 && <span className="games-bar" style={{ width: `${Math.max(1, (row.value / most) * 100)}%` }} />}
              </td>
              <td>
                <b>{unpriced(row) ? '—' : priceText(row.value, currency)}</b>
                <small className="games-narrow">{row.change != null && !unpriced(row) && change(row)}</small>
              </td>
              <td className="games-wide">{change(row)}</td>
              <td className="games-wide">{formatCount(row.cards)}</td>
              <td className="games-wide">{formatCount(row.unsorted)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
