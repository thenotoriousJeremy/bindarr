import { Boxes, FileUp, ScanLine, Search } from 'lucide-react';
import { gameLabel, offersPacks } from '../../utils/games';
import { useT } from '../../utils/i18n';

// A game nobody has cards of yet: the ways to get some in, and where the others are. A game
// without boosters starts with its packs.
// `other` is the game with the most cards, { game, n }, if any has some.
export default function EmptyCards({ game, other, nav }) {
  const { t } = useT();
  const ways = [
    game && offersPacks(game) ? ['packs', Boxes, nav.packs] : ['scan', ScanLine, nav.scan], ['import', FileUp, nav.importList], ['find', Search, nav.find],
  ];
  return (
    <div className="cards-empty">
      <h2>{game ? t('cards.emptyGame', { game: gameLabel(game, true) }) : t('cards.empty')}</h2>
      {other && <p>{t('cards.emptyOther', { count: other.n, game: gameLabel(other.game, true) })}</p>}
      <div>
        {ways.map(([key, Icon, go]) => (
          <button key={key} type="button" className="glass-panel cards-way" onClick={go}>
            <Icon size={26} aria-hidden="true" />
            <b>{t(`cards.way.${key}`)}</b>
            <span>{t(`cards.wayHint.${key}`)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
