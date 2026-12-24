import { useState } from 'react';
import CardImage from '../CardImage';
import { failureText } from '../../utils/apiError';
import { takesGame } from '../../utils/games';
import { useT } from '../../utils/i18n';
import { formatCount } from '../../utils/translate';
import { useApi } from '../../utils/useApi';
import { useFx } from '../../utils/useFx';

const BOARDS = ['commander', 'mainBoard', 'sideBoard'];

// One ready-made deck before it goes in: what is in it, what it is worth, and what is to
// become of it. onAdd(deck, { mode, deck_box, location_id, deck_name }).
export default function PreconDeck({ file, active = true, busy, disabled, refused, onAdd }) {
  const { t } = useT();
  const { show } = useFx();
  const at = `file=${encodeURIComponent(file)}`;
  const { data: deck, error, refetch } = useApi(`/api/precons/deck?${at}`);
  // Its cards may have to be looked up first, so the rest doesn't wait for it.
  const { data: value } = useApi(deck ? `/api/precons/worth?${at}` : null);
  const { data: locations } = useApi(active ? '/api/locations' : null);
  const [cards, setCards] = useState(true);
  const [asDeck, setAsDeck] = useState(true);
  const [box, setBox] = useState(true);
  const [boxId, setBoxId] = useState('');
  const [name, setName] = useState(null);

  if (error) return <p className="add-hint" role="alert">{failureText(t, error, 'precon.errDeck')} <button type="button" className="finder-link" onClick={refetch}>{t('common.retry')}</button></p>;
  if (!deck) return <p className="add-hint add-waiting" role="status"><span className="spinner finder-spinner" /> {t('common.loading')}</p>;

  const boxes = (Array.isArray(locations) ? locations : []).filter(l => takesGame(l, 'mtg'));
  const facts = [
    ...(deck.kinds ? ['creatures', 'spells', 'lands'].filter(k => deck.kinds[k] > 0).map(k => [t(`precon.${k}`), deck.kinds[k]]) : []),
    ...(value?.have > 0 ? [[t('precon.have'), formatCount(value.have)]] : []),
  ];
  const submit = (e) => {
    e.preventDefault();
    onAdd(deck, {
      mode: cards && asDeck ? 'both' : cards ? 'collection' : 'deck',
      deck_box: cards && box,
      location_id: cards && !box && boxId ? Number(boxId) : null,
      deck_name: name ?? deck.name,
    });
  };
  const tick = (label, on, set) => <label className="find-choice"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} disabled={busy} /> <span>{label}</span></label>;

  return (
    <form className="precon-deck" onSubmit={submit}>
      <div className="precon-look">
        {deck.cover && <CardImage card={deck.cover} alt="" />}
        <div>
          <h3>{deck.name}</h3>
          <p>{[deck.set_name || deck.code, deck.releaseDate?.slice(0, 4)].filter(Boolean).join(' · ')}</p>
          <p>
            {[deck.type, t('cards.nCards', { count: deck.copies })].filter(Boolean).join(' · ')}
            {value?.worth ? <><br /><b>{t('precon.worth', { amount: show(value.worth, value.currency).text })}</b></> : null}
            {value?.worth && value.unpriced > 0 ? <small> {t('precon.unpriced', { count: value.unpriced })}</small> : null}
          </p>
          {facts.length > 0 && <dl>{facts.map(([what, count]) => <div key={what}><dt>{what}</dt><dd>{count}</dd></div>)}</dl>}
        </div>
      </div>

      <details className="add-more precon-cards">
        <summary>{t('precon.contents')}</summary>
        {BOARDS.filter(b => deck.boards[b]?.length).map(b => (
          <div key={b}>
            <h4>{t(`precon.board.${b}`)}</h4>
            <ul>
              {deck.boards[b].map((c, i) => (
                <li key={i}><span>{c.count}</span> <span>{c.name}{(c.isFoil || c.isEtched) && <small> {t('printing.foil')}</small>}</span> <small>{c.setCode} {c.number}</small></li>
              ))}
            </ul>
          </div>
        ))}
      </details>

      <div className="precon-ticks">
        {tick(t('precon.addCards', { count: deck.copies }), cards, setCards)}
        {tick(t('precon.makeDeck'), asDeck, setAsDeck)}
        {cards && tick(t('precon.giveBox'), box, setBox)}
      </div>
      {cards && !box && (
        <label className="add-field">
          <span>{t('add.where')}</span>
          <select className="select-control" value={boxId} onChange={(e) => setBoxId(e.target.value)} disabled={busy}>
            <option value="">{t('cards.unsorted')}</option>
            {boxes.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
      )}
      {(asDeck || (cards && box)) && (
        <label className="add-field">
          <span>{t('common.name')}</span>
          <input type="text" className="input-control" value={name ?? deck.name} maxLength={100} onChange={(e) => setName(e.target.value)} disabled={busy} />
        </label>
      )}
      <button type="submit" className="btn btn-primary" disabled={busy || disabled || !(cards || asDeck)}>
        {busy && <span className="spinner finder-spinner" />} {t(busy ? 'search.adding' : 'precon.add')}
      </button>
      {refused && <p className="import-problem" role="alert">{refused.text}</p>}
    </form>
  );
}
