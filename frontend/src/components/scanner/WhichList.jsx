import { Check } from 'lucide-react';
import LangFallbackNote from './LangFallbackNote';
import { RowBody } from '../finder/FinderRow';
import { cardRow } from '../../utils/finder';
import { displayName } from '../../utils/languages';
import { usePhone } from '../../utils/useMediaQuery';
import { useT } from '../../utils/i18n';

// Cards to choose the right one from, each with "It's this".
export default function WhichList({ cards, game, onPick }) {
  const { t } = useT();
  const phone = usePhone();
  return (
    <ul className="which-list">
      {cards.map(card => (
        <li key={card.id} className="finder-row">
          <RowBody row={cardRow({ card })} words={[]} game={game} chips={[]} phone={phone} />
          <button type="button" className="count-add" onClick={() => onPick(card)} aria-label={t('scan.itsThisCard', { name: displayName(card), from: `${card.set_name} #${card.number}` })}>
            <Check size={16} aria-hidden="true" /> <span>{t('scan.itsThis')}</span>
          </button>
          <LangFallbackNote card={card} />
        </li>
      ))}
    </ul>
  );
}
