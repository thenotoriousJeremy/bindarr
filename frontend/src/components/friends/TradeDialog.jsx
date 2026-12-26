import { useId, useState } from 'react';
import { ChevronLeft, Plus, X } from 'lucide-react';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';
import { cardDetails, cardKey, cardName, tradeLine } from '../../utils/friendsView';
import Modal from '../Modal';
import QuantityInput from '../QuantityInput';
import { ask } from '../../utils/ask';
import { ShelfCards } from './Shelf';
import { Picture } from './parts';
import { usePicks } from './usePicks';
import { useShelf } from './useShelf';

// One side of the trade: its cards, how many of each, and adding more.
function Side({ title, lines, onChange, onAdd }) {
  const { t } = useT();
  return (
    <section>
      <h4>{title}</h4>
      {lines.length > 0 && (
        <ul className="friend-trade-lines">
          {lines.map((card) => {
            const most = card.has;
            return (
              <li key={cardKey(card)}>
                <Picture card={{ ...card, qty: 1 }} />
                <div>
                  <strong>{cardName(card)}</strong>
                  <div className="friend-hint">{cardDetails(t, card)}</div>
                </div>
                {most > 1 && (
                  <QuantityInput max={most} value={card.qty || 1} aria-label={t('friends.trade.howMany', { card: cardName(card) })}
                    onChange={(qty) => onChange(card, qty)} />
                )}
                <button type="button" className="btn btn-secondary btn-icon-only" onClick={() => onChange(card, 0)} aria-label={t('friends.trade.leaveOut', { card: cardName(card) })}><X size={14} /></button>
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className="btn btn-secondary" onClick={onAdd}><Plus size={15} aria-hidden="true" /> {t('addMenu.title')}</button>
    </section>
  );
}

// Ask a friend for a trade: what one gets, what one gives, and a note. `want` and `give` are
// what to begin with, and `insteadOf` the request of theirs this answers, with its cards as
// they had them.
export default function TradeDialog({ friend, want = [], give = [], insteadOf = null, onSent, onClose, showToast }) {
  const { t } = useT();
  const title = useId();
  const field = useId();
  const begin = (card) => (insteadOf ? { ...card, qty: card.qty || 1, has: 100 } : tradeLine(card));
  const sides = { want: usePicks(want.map(begin)), give: usePicks(give.map(begin)) };
  const [picking, setPicking] = useState(null);   // 'want' or 'give' while choosing cards
  const [of, setOf] = useState('trade');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const { shown } = useShelf(friend.id, { view: 'shelves' });
  const opens = shown?.opens || [];
  const theirs = opens.includes('collection') ? ['trade', 'collection'] : opens.includes('trade') ? ['trade'] : [];
  const offered = picking === 'give' ? ['trade', 'collection'] : theirs;
  const from = offered.includes(of) ? of : offered[0];

  const pick = (card) => sides[picking].toggle(tradeLine(card));
  const change = (side) => (card, qty) => sides[side].setPicks(now => (
    qty ? now.map(other => (cardKey(other) === cardKey(card) ? { ...other, qty } : other)) : now.filter(other => cardKey(other) !== cardKey(card))
  ));
  const count = sides.want.picks.length + sides.give.picks.length;
  // Changed from what it opened with: cards added or left out, or other numbers.
  const asSent = (picks) => picks.map(card => `${cardKey(card)}×${card.qty || 1}`).join();
  const [opened] = useState(() => [asSent(sides.want.picks), asSent(sides.give.picks)].join(';'));
  const dirty = !!note.trim() || [asSent(sides.want.picks), asSent(sides.give.picks)].join(';') !== opened;
  // Cancel and the cross ask first, as Escape does.
  const leave = async () => {
    if (!dirty || await ask({ title: t('ask.discard'), yes: t('ask.discardYes'), no: t('ask.discardNo') })) onClose();
  };

  const send = async (e) => {
    e.preventDefault();
    setSending(true);
    try {
      await sendJson('/api/friends/trades', 'POST', { friend: friend.id, want: sides.want.picks, give: sides.give.picks, note, instead_of: insteadOf });
      showToast(t('friends.trade.sent', { name: friend.name }));
      onSent();
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
      setSending(false);
    }
  };

  return (
    <Modal onClose={onClose} labelledBy={title} dirty={dirty} className="glass-panel friend-dialog">
      <header className="friend-dialog-head">
        <h3 id={title}>{t(insteadOf ? 'friends.trade.counterTitle' : 'trades.tradeWith', { name: friend.name })}</h3>
        <button type="button" className="btn btn-secondary btn-icon-only" onClick={leave} aria-label={t('common.close')}><X size={16} /></button>
      </header>
      {picking ? (
        <>
          <div className="friend-buttons">
            <button type="button" className="btn btn-primary" onClick={() => setPicking(null)}>
              <ChevronLeft size={16} aria-hidden="true" /> {t('friends.trade.done', { count: sides[picking].picks.length })}
            </button>
          </div>
          {offered.length > 1 && (
            <div className="sub-nav-tabs">
              {offered.map(key => (
                <button key={key} type="button" className={`sub-nav-tab${from === key ? ' active' : ''}`} aria-pressed={from === key} onClick={() => setOf(key)}>{t(`friends.shelf.${key}`)}</button>
              ))}
            </div>
          )}
          {from ? (
            <ShelfCards
              key={`${picking} ${from}`} friend={picking === 'give' ? null : friend} of={from} mine={picking === 'give'}
              picked={sides[picking].keys} onPick={pick} showToast={showToast}
            />
          ) : <p className="friend-hint">{t('friends.trade.cannotLook', { name: friend.name })}</p>}
        </>
      ) : (
        <form onSubmit={send} className="friend-trade-form">
          <Side title={t('trades.get')} lines={sides.want.picks} onChange={change('want')} onAdd={() => setPicking('want')} />
          <Side title={t('trades.give')} lines={sides.give.picks} onChange={change('give')} onAdd={() => setPicking('give')} />
          <div className="form-group">
            <label htmlFor={field}>{t('trades.noteFor')}</label>
            <textarea id={field} className="input-control" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            <span className="friend-hint">{t('friends.trade.noteHint')}</span>
          </div>
          <div className="friend-buttons">
            <button type="submit" className="btn btn-primary" disabled={sending || !count}>{t('friends.trade.send')}</button>
            <button type="button" className="btn btn-secondary" onClick={leave}>{t('common.cancel')}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
