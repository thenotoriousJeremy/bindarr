import { useEffect, useId, useRef, useState } from 'react';
import { Ban, Flag } from 'lucide-react';
import { isDeviceMode } from '../../apiBase';
import { CONTACT_EMAIL } from '../../utils/repo';
import { useApi } from '../../utils/useApi';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { ask, askText } from '../../utils/ask';
import { useT } from '../../utils/i18n';
import { friendsStatus } from '../../utils/friendsStatus';
import { useFriendsStatus } from '../../utils/useFriendsStatus';
import { cardDetails, cardName, showable, tradeGroups } from '../../utils/friendsView';
import Modal from '../Modal';
import ActionMenu from './ActionMenu';
import { Ago, AvatarLink, Picture } from './parts';

function Cards({ title, cards }) {
  const { t } = useT();
  return (
    <div>
      <h4>{title}</h4>
      {cards.length ? (
        <ul className="friend-trade-lines">
          {showable(cards).map((card, i) => (
            <li key={i}>
              <Picture card={card} />
              <div><strong>{cardName(card)}</strong><div className="friend-hint">{cardDetails(t, card)}</div></div>
            </li>
          ))}
        </ul>
      ) : <p className="friend-hint">{t('trades.nothing')}</p>}
    </div>
  );
}

// Where a trade stands, in words, for whoever is reading.
function standing(trade) {
  if (trade.state === 'open') return trade.mine ? 'friends.trade.waiting' : 'friends.trade.asksYou';
  if (trade.state !== 'accepted') return `friends.trade.${trade.state}`;
  if (trade.done) return trade.their_done ? 'friends.trade.finished' : 'friends.trade.finishedYou';
  return trade.their_done ? 'friends.trade.finishedThem' : 'friends.trade.accepted';
}

function Trade({ trade, onAnswer, onSwap, act, onBlock, onVisit }) {
  const { t } = useT();
  const { name } = trade;
  const cancel = async () => await ask({ title: t('friends.trade.askCancel', { name }), text: t('friends.trade.askCancelText'), yes: t('friends.trade.callOff'), no: t('friends.trade.askCancelNo') })
    && act(() => sendJson(`/api/friends/trades/${trade.id}/cancel`, 'POST'), 'friends.trade.nowCancelled');
  const report = async () => {
    // Nobody runs a phone on its own, so there is nobody here to send it to.
    if (isDeviceMode()) {
      const text = t('friends.trade.reportAlone', { address: CONTACT_EMAIL });
      if (await ask({ title: t('friends.trade.report'), text, yes: t('friends.trade.removeOffer') })) act(() => sendJson(`/api/friends/trades/${trade.id}/report`, 'POST', {}), 'friends.trade.removed');
      return;
    }
    const reason = await askText({ title: t('friends.trade.reportPrompt'), label: t('friends.trade.reportLabel'), optional: true, yes: t('friends.report') });
    if (reason !== null) act(() => sendJson(`/api/friends/trades/${trade.id}/report`, 'POST', { reason }), 'friends.trade.reported');
  };
  return (
    <article className="friend-post friend-trade">
      <header className="friend-post-head">
        <AvatarLink name={name} picture={trade.picture} onClick={() => onVisit({ friend: trade.friend })} />
        <div>
          <button type="button" className="friend-name" onClick={() => onVisit({ friend: trade.friend })}>{name}</button>
          <div className="friend-post-when">
            <span>{t(standing(trade), { name })}</span> <Ago at={trade.changed_at} />
            {trade.news && <span className="friend-post-new">{t('friends.new')}</span>}
          </div>
        </div>
        {!trade.mine && (
          <ActionMenu
            label={t('friends.trade.menu')}
            items={[
              { key: 'report', label: t('friends.trade.report'), Icon: Flag, danger: true, run: report },
              { key: 'block', label: t('friends.blockName', { name }), Icon: Ban, danger: true, run: () => onBlock({ id: trade.friend, name }) },
            ]}
          />
        )}
      </header>
      <div className="friend-trade-sides">
        <Cards title={t('trades.get')} cards={trade.want} />
        <Cards title={t('trades.give')} cards={trade.give} />
      </div>
      {trade.note && <blockquote><strong>{trade.mine ? t('trades.you') : name}:</strong> {trade.note}</blockquote>}
      {trade.answer && <blockquote><strong>{trade.mine ? name : t('trades.you')}:</strong> {trade.answer}</blockquote>}
      <div className="friend-buttons">
        {trade.state === 'open' && !trade.mine && <button type="button" className="btn btn-primary" onClick={() => onAnswer(trade)}>{t('friends.trade.answer')}</button>}
        {trade.state === 'accepted' && !trade.done && <button type="button" className="btn btn-primary" onClick={() => onSwap(trade)}>{t('friends.trade.swapped')}</button>}
        {((trade.state === 'open' && trade.mine) || (trade.state === 'accepted' && !trade.done && !trade.their_done)) && (
          <button type="button" className="btn btn-secondary" onClick={cancel}>{t(trade.state === 'open' ? 'trades.takeBack' : 'friends.trade.callOff')}</button>
        )}
      </div>
    </article>
  );
}

function AnswerDialog({ trade, act, onCounter, onClose }) {
  const { t } = useT();
  const title = useId();
  const field = useId();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const say = async (yes) => {
    setBusy(true);
    const sent = await act(() => sendJson(`/api/friends/trades/${trade.id}/answer`, 'POST', { yes, note }), yes ? 'transfer.accepted' : 'transfer.rejected');
    if (sent) onClose(); else setBusy(false);
  };
  return (
    <Modal onClose={onClose} labelledBy={title} dirty={!!note.trim()} className="glass-panel friend-dialog is-narrow">
      <h3 id={title}>{t('friends.trade.answerTitle', { name: trade.name })}</h3>
      <p className="friend-hint">{t('friends.trade.answerHint')}</p>
      <div className="form-group">
        <label htmlFor={field}>{t('trades.noteFor')}</label>
        <textarea id={field} className="input-control" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} data-autofocus />
      </div>
      <div className="friend-buttons">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => say(true)}>{t('friends.accept')}</button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => say(false)}>{t('friends.decline')}</button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => onCounter(trade)}>{t('trades.counter')}</button>
      </div>
    </Modal>
  );
}

// The cards have changed hands: bring this collection up to date, or leave it as it is.
function SwapDialog({ trade, onDone, onClose, showToast }) {
  const { t } = useT();
  const title = useId();
  const [busy, setBusy] = useState(false);
  const finish = async (move) => {
    setBusy(true);
    try {
      const { data } = await sendJson(`/api/friends/trades/${trade.id}/complete`, 'POST', { move });
      onDone(move, data);
      onClose();
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
      setBusy(false);
    }
  };
  return (
    <Modal onClose={onClose} labelledBy={title} className="glass-panel friend-dialog is-narrow">
      <h3 id={title}>{t('friends.trade.swapTitle')}</h3>
      <p>{t('friends.trade.swapHint', { name: trade.name })}</p>
      <div className="friend-buttons">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => finish(true)}>{t('friends.trade.swapMove')}</button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => finish(false)}>{t('friends.trade.swapOnly')}</button>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
      </div>
    </Modal>
  );
}

// Trade requests with friends: what waits for this account, what waits for them, and what
// is over. `onCounter` opens the dialog for a request of one's own instead (TradeDialog).
export default function Trades({ active, act, onBlock, onVisit, onCounter, onUpdate, showToast }) {
  const { t } = useT();
  const { news } = useFriendsStatus();
  const [finished, setFinished] = useState(0);   // how many finished ones to ask for, once more are wanted
  const { data, error, refetch } = useApi(`/api/friends/trades${finished ? `?finished=${finished}` : ''}`, undefined, { enabled: active, deps: [news] });
  const [answering, setAnswering] = useState(null);
  const [swapping, setSwapping] = useState(null);
  const trades = data?.trades;

  // Reading the list is having seen it, up to the newest thing on it.
  const newest = trades ? Math.max(0, ...trades.filter(trade => trade.news).map(trade => trade.changed_at)) : 0;
  const seen = useRef(0);
  useEffect(() => {
    if (!active || newest <= seen.current) return;
    seen.current = newest;
    sendJson('/api/friends/trades/seen', 'POST', { up_to: newest })
      .then(({ data: summary }) => friendsStatus.set(summary))
      .catch(() => { seen.current = 0; });
  }, [active, newest]);

  if (!trades) {
    return error ? <p role="alert" className="friend-problem">{apiErrorText(t, error.body, 'friends.errLoad')}</p> : <div className="spinner" aria-label={t('common.loading')} />;
  }
  if (!trades.length) return <p className="friend-empty">{t('friends.trade.none')}</p>;

  const does = async (...what) => { const done = await act(...what); refetch(); return done; };
  // No undo: bringing back the cards given away would not take out the ones received.
  const done = (moved, { trash_batch: gave, warnings }) => {
    refetch();
    if (moved) onUpdate?.();
    showToast(t(!moved ? 'friends.trade.marked' : warnings?.length ? 'friends.trade.updatedDecks' : gave ? 'friends.trade.updatedTrash' : 'friends.trade.updated'));
  };
  const clear = async () => await ask({ title: t('friends.trade.askClear'), text: t('friends.trade.askClearText'), yes: t('friends.clear.yes') }) && does(() => sendJson('/api/friends/trades', 'DELETE'));

  return (
    <>
      {tradeGroups(trades).map(([key, list]) => list.length > 0 && (
        <section key={key} className="friend-trades">
          <h3 className="friend-group">{t(`friends.trade.group.${key}`)}</h3>
          {list.map(trade => <Trade key={trade.id} trade={trade} act={does} onAnswer={setAnswering} onSwap={setSwapping} onBlock={onBlock} onVisit={onVisit} />)}
          {key === 'over' && data.more && <button type="button" className="btn btn-secondary friend-older" onClick={() => setFinished(list.length + 50)}>{t('find.more')}</button>}
          {key === 'over' && <button type="button" className="btn btn-secondary friend-older" onClick={clear}>{t('friends.trade.clear')}</button>}
        </section>
      ))}
      {answering && <AnswerDialog trade={answering} act={does} onClose={() => setAnswering(null)} onCounter={(trade) => { setAnswering(null); onCounter(trade); }} />}
      {swapping && <SwapDialog trade={swapping} onDone={done} onClose={() => setSwapping(null)} showToast={showToast} />}
    </>
  );
}
