import { Fragment } from 'react';
import RiotNotice from '../RiotNotice';
import { parseSqliteUtc } from '../../utils/undo';
import { priceText } from '../../utils/formatPrice';
import { canOpenTradeHistory } from '../../utils/tradeAccess';
import { receivedFromText } from '../../utils/transferView';
import { certPage } from '../../utils/slab';
import { langLabel, translatedName } from '../../utils/languages';
import { useApi } from '../../utils/useApi';
import { isDeviceMode } from '../../apiBase';
import { useT } from '../../utils/i18n';

const many = (list) => (Array.isArray(list) ? list : []);
const statsOf = (card) => {
  if (typeof card.attributes !== 'string') return card.attributes;
  try { return JSON.parse(card.attributes); } catch { return null; }
};

// Where a copy came from by trade or gift: from a member, from somebody outside Bindarr,
// or written down afterwards. Each leads to its record where this device keeps it.
function cameFrom(t, row) {
  return [
    row.acquired_transfer_id != null && { type: 'internal', id: row.acquired_transfer_id, text: receivedFromText(t, { ...row, acquired_transfer_type: row.acquired_transfer_type === 'gift' ? 'gift' : 'trade' }) },
    row.acquired_external_transaction_id != null && {
      type: 'external', id: row.acquired_external_transaction_id,
      text: receivedFromText(t, { ...row, acquired_external_transaction_type: row.acquired_external_transaction_type === 'gift' ? 'gift' : 'trade' }, { outside: true }),
    },
    row.acquired_historical_trade_id != null && {
      type: 'historical', id: row.acquired_historical_trade_id, text: t('inspector.historicalTrade', { user: row.acquired_historical_trade_partner || t('transfer.unknownUser') }),
    },
  ].filter(Boolean);
}

// The sealed product a copy was pulled from.
function Pulled({ row }) {
  const { t } = useT();
  const about = [
    row.sealed_product_type, row.sealed_product_set_name, row.sealed_unit_number && t('sealed.unitLabel', { n: row.sealed_unit_number }),
    row.sealed_product_store, row.sealed_product_date, row.sealed_product_unit_price != null && t('panel.each', { price: priceText(row.sealed_product_unit_price) }),
  ].filter(Boolean).join(' · ');
  return (
    <div className="card-pulled">
      {row.sealed_product_image_url && <img src={row.sealed_product_image_url} alt="" />}
      <p>
        <b>{row.sealed_product_name}</b>
        <small>{about}</small>
        {row.sealed_product_contents_note && <small>{row.sealed_product_contents_note}</small>}
        {row.sealed_product_notes && <small>{row.sealed_product_notes}</small>}
        {row.sealed_product_id != null && <a className="finder-link" href={`https://www.tcgplayer.com/product/${row.sealed_product_id}`} target="_blank" rel="noopener noreferrer">{t('inspector.viewSealedProduct')}</a>}
      </p>
    </div>
  );
}

// What there is to know about the card, and about the copies of it (`rows`).
export default function CardDetails({ card, rows, onViewTrade }) {
  const { t, locale } = useT();
  const owned = rows || [];
  const { data: decks } = useApi(`/api/cards/${encodeURIComponent(card.card_id || card.id)}/decks`);
  const stats = statsOf(card);
  const riftbound = card.game === 'riftbound';
  const champions = card.game === 'champions';
  const kinds = [...many(card.types), ...many(card.subtypes)];
  const once = (list) => [...new Set(list.filter(Boolean))];
  const added = once(owned.map(row => row.added_at)).map(parseSqliteUtc).filter(Boolean).sort((a, b) => a - b);
  const day = (at) => at.toLocaleDateString(locale, { dateStyle: 'medium' });
  const came = owned.flatMap(row => cameFrom(t, row)).filter((one, i, list) => list.findIndex(x => x.type === one.type && x.id === one.id) === i);
  const pulled = owned.filter(row => row.sealed_unit_id != null && row.sealed_product_name).filter((row, i, list) => list.findIndex(x => x.sealed_unit_id === row.sealed_unit_id) === i);
  const certs = owned.filter((row, i) => row.cert_number && owned.findIndex(x => x.grader === row.grader && x.cert_number === row.cert_number) === i);
  // Slabs of several graders: each number says whose it is.
  const certText = (row) => (once(certs.map(one => one.grader)).length > 1 ? `${row.grader} ${row.cert_number}` : row.cert_number);
  const deviceMode = isDeviceMode();
  const fact = (label, value) => value && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>;

  return (
    <>
      <dl className="card-facts">
        {fact(t('panel.english'), translatedName(card))}
        {fact(t('panel.rarity'), card.rarity)}
        {fact(t('panel.type'), kinds.length || card.game !== 'mtg' ? once([(riftbound || champions) && card.supertype, ...kinds]).join(', ') : t('deck.chartColorless'))}
        {riftbound && stats && fact(t('home.numbers'), ['energy', 'might', 'power'].filter(k => stats[k] != null).map(k => `${t(`riftbound.${k}`)} ${stats[k]}`).join(' · '))}
        {fact(t('panel.set'), card.set_name)}
        {/* What it is kept and played with: a hero's cards, a villain's, a module's. */}
        {champions && stats?.set && fact(t(stats.set_type === 'hero' ? 'champions.hero' : 'champions.encounterSet'), stats.set)}
        {champions && stats && fact(t('champions.inPack'), `×${stats.quantity}`)}
        {fact(t('card.language'), (owned.length ? once(owned.map(row => row.language)) : [card.language]).map(langLabel).join(', '))}
        {fact(t('card.certNumber'), certs.length > 0 && certs.map((row, i) => {
          const page = certPage(row.grader, row.cert_number);
          return (
            <Fragment key={`${row.grader}${row.cert_number}`}>
              {i > 0 && ', '}
              {page ? <a className="finder-link" href={page} target="_blank" rel="noopener noreferrer" title={t('card.certPage', { grader: row.grader })}>{certText(row)}</a> : certText(row)}
            </Fragment>
          );
        }))}
        {fact(t('panel.added'), added.length > 1 && day(added[0]) !== day(added.at(-1)) ? `${day(added[0])} – ${day(added.at(-1))}` : added.length > 0 && day(added[0]))}
        {fact(t('panel.artist'), card.artist)}
        {came.map(one => (
          <div key={`${one.type}${one.id}`}>
            <dt>{t('panel.came')}</dt>
            <dd>{onViewTrade && canOpenTradeHistory(one.type, { deviceMode })
              ? <button type="button" className="finder-link" onClick={() => onViewTrade({ type: one.type, id: one.id })}>{one.text}</button> : one.text}</dd>
          </div>
        ))}
        {many(decks).map(deck => fact(t('panel.inDeck', { name: deck.name }), [
          deck.exact_qty > 0 && t('panel.nCopies', { count: deck.exact_qty }),
          deck.other_printings_qty > 0 && t('lists.deckQtyOther', { count: deck.other_printings_qty }),
        ].filter(Boolean).join(' · ')))}
      </dl>
      {(riftbound || champions) && card.card_text && <p className="card-text">{card.card_text}</p>}
      {pulled.map(row => <Pulled key={row.sealed_unit_id} row={row} />)}
      {/* Riot requires this next to its cards. */}
      {riftbound && <RiotNotice />}
    </>
  );
}
