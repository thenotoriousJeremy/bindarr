import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, ChevronRight, Search, X } from 'lucide-react';
import GameChips from '../GameChips';
import Modal from '../Modal';
import { RowBody } from './FinderRow';
import { askServer, useAnswer } from './useAnswer';
import { cardRow, nameRow, printingRow, printingsUrl, resultsUrl } from '../../utils/finder';
import { apiErrorText } from '../../utils/apiError';
import { displayName } from '../../utils/languages';
import { getCurrency } from '../../utils/formatPrice';
import { useOneGame } from '../../utils/currentGame';
import { useT } from '../../utils/i18n';

const TYPING = 150;
const AT_ONCE = 30;

// The search of the box at the top, in place: it finds cards to put on something (a
// list), which `title` names. `game` is the only one that thing takes, or null for any.
// `label` and `Icon` are what a card's button says and shows, `has(card)` whether it is on
// there already, and `onAdd(card)` puts it there. A Magic name stands for its printings,
// which take its place when it is pressed.
export default function AddFinder({ title, game: only, label, Icon, has, onAdd, onClose, children }) {
  const { t } = useT();
  const titleId = useId();
  const [here, pickGame] = useOneGame();
  const game = only || here;
  const [line, setLine] = useState('');
  const [name, setName] = useState(null);
  const q = line.trim();
  const ask = { q, game, lang: 'en', currency: getCurrency() };
  const { answer, error, settled } = useAnswer(
    q ? [game, q, name].join('\n') : null,
    (deep, signal) => askServer(name
      ? printingsUrl({ ...ask, name, sort: 'cheap', limit: AT_ONCE, deep })
      : resultsUrl({ ...ask, scope: 'all', sort: 'best', limit: AT_ONCE, offset: 0, deep }), signal),
    { wait: TYPING },
  );
  const names = !name && answer?.byName ? answer.rows.map(nameRow) : null;
  const cards = name ? (answer?.printings?.rows || []).map(printingRow) : names ? [] : (answer?.rows || []).map(row => cardRow({ ...row, want: null }));
  const busy = !!q && (!settled || !!answer?.asking);
  const type = (next) => { setLine(next); setName(null); };

  return createPortal(
    <Modal onClose={onClose} labelledBy={titleId} overlayClassName="modal-overlay modal-overlay--sheet" className="which-card add-finder">
      <div className="add-sheet-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      {!only && pickGame && <GameChips value={here} onChange={(next) => { pickGame(next); setName(null); }} />}
      <form className="finder-box" onSubmit={(e) => e.preventDefault()} role="search">
        <Search size={18} className="finder-glass" aria-hidden="true" />
        <input className="finder-input" type="search" enterKeyHint="search" autoComplete="off" autoCorrect="off" spellCheck={false} data-autofocus value={line} onChange={(e) => type(e.target.value)} placeholder={t('finder.placeholder')} aria-label={t('finder.placeholder')} />
        {busy && <span className="spinner finder-spinner" />}
        {line && <button type="button" className="finder-tool" onClick={() => type('')} aria-label={t('common.clearSearch')}><X size={18} aria-hidden="true" /></button>}
      </form>
      {name && <button type="button" className="finder-link" onClick={() => setName(null)}><ArrowLeft size={16} aria-hidden="true" /> {name}</button>}
      {error && <p className="finder-note">{apiErrorText(t, error.body, 'finder.noAnswer')}</p>}
      {q && !busy && !error && !names?.length && !cards.length && <p className="finder-note">{t('cards.nothingFound')}</p>}
      <ul className="add-finder-rows">
        {names?.map(row => (
          <li key={row.id} className="find-line">
            <button type="button" className="find-line-open" onClick={() => setName(row.name)}><RowBody row={row} words={answer.words} game={game} phone /><ChevronRight size={18} aria-hidden="true" /></button>
          </li>
        ))}
        {cards.map((row) => {
          const on = has(row.card);
          return (
            <li key={row.id} className="find-line">
              <div className="find-line-open"><RowBody row={row} words={answer.words} chips={answer.chips} game={game} phone /></div>
              <button type="button" className="finder-chip" aria-pressed={on} disabled={on} onClick={() => onAdd(row.card)} aria-label={`${on ? t('lists.onIt') : label}: ${displayName(row.card)}, ${row.card.set_name} ${row.card.number || ''}`}>
                {on ? <Check size={16} aria-hidden="true" /> : <Icon size={16} aria-hidden="true" />} {on ? t('lists.onIt') : label}
              </button>
            </li>
          );
        })}
      </ul>
      {children && <p className="add-hint">{children}</p>}
    </Modal>,
    document.body,
  );
}
