import { Box, ChevronRight, Clock, Heart, Layers, Library, MapPin, Swords } from 'lucide-react';
import CardImage from '../CardImage';
import Price from '../Price';
import CountOrAdd from './CountOrAdd';
import { marks } from '../../../../shared/cardFind.mjs';
import { copyToAdd, stackPlaceText } from '../../utils/finder';
import { conditionShort, containerTypeKey, printingShort } from '../../utils/cardOptions';
import { displayName, isEnglish, langLabel } from '../../utils/languages';
import { resolveCardPrice } from '../../utils/resolveCardPrice';
import { gameLabel, showsWorth } from '../../utils/games';
import { useT } from '../../utils/i18n';

// The name with the letters typed picked out.
const Marked = ({ text, words }) => marks(text, words).map(([part, hit], i) => (hit ? <b key={i}>{part}</b> : part));

const facts = (list) => list.filter(Boolean).join(' · ');
const numberOf = (card) => (card.number ? `#${card.number}` : null);

// A picture or a round icon, a name, a line about it. `cell` is what makes it, and what
// is beside it, part of a grid, where the row is in one.
function What({ card, Icon, name, words = [], cell, children }) {
  return (
    <div {...cell} className="finder-what">
      {card ? <CardImage card={card} alt="" className="finder-pic" loading="lazy" /> : <span className="finder-icon"><Icon size={17} aria-hidden="true" /></span>}
      <div className="finder-lines">
        <div className="finder-name"><Marked text={name} words={words} /></div>
        {children && <div className="finder-about">{typeof children === 'string' ? <span>{children}</span> : children}</div>}
      </div>
    </div>
  );
}

// "Commander Legends · #187 · Foil": a long set name is cut, what follows it is not.
const Facts = ({ set, rest }) => <span className="finder-facts">{set && <span className="finder-set">{set}</span>}{rest && <span>{rest}</span>}</span>;

// A stack of the user's copies: what they are, and where.
function OwnRow({ row: { card, stack }, row, words, game, justAdded, cell }) {
  const { t } = useT();
  const price = resolveCardPrice(card, stack.finish);
  return (
    <>
      <What card={card} name={displayName(card)} words={words} cell={cell}>
        <Facts set={card.set_name} rest={facts([numberOf(card), printingShort(t, stack.finish, game), stack.grader ? `${stack.grader} ${stack.grade ?? ''}`.trim() : conditionShort(t, stack.condition), !isEnglish(stack.language) && langLabel(stack.language)])} />
        <span className="finder-place"><MapPin size={14} aria-hidden="true" /> {stackPlaceText(t, stack, justAdded === row.id)}</span>
      </What>
      <div {...cell} className="finder-price">{showsWorth(game, price) && <Price value={price} currency={card.price_currency} />}</div>
    </>
  );
}

// A card, with the finish and price of the copy + would add. Neither is known before
// its details have been looked up.
function CardRow({ row: { kind, card, want }, words, game, chips, phone, cell }) {
  const { t } = useT();
  const { printing } = copyToAdd(card, chips, game);
  // One of a name's printings is told apart by its set, not by the name again.
  const bySet = kind === 'printing';
  // On a phone the name of the set needs the finish's room.
  const finish = !card.incomplete && (bySet || !phone) && printingShort(t, printing, game);
  const about = facts([numberOf(card), finish, !isEnglish(card.language) && langLabel(card.language)]);
  const price = resolveCardPrice(card, printing);
  return (
    <>
      <What card={card} name={bySet ? card.set_name : displayName(card)} words={bySet ? [] : words} cell={cell}>
        <Facts set={!bySet && card.set_name} rest={about} />
        {want && <span className="finder-want" title={t('wishlist.onWishlist')}><Heart size={13} fill="currentColor" aria-label={t('wishlist.onWishlist')} /></span>}
      </What>
      <div {...cell} className="finder-price">{price > 0 && <Price value={price} currency={card.price_currency} />}</div>
    </>
  );
}

function SetRow({ row: { set }, words, game, cell }) {
  const { t } = useT();
  // Magic's sets come with a kind ("premium_deck") where the others have a series.
  const about = game === 'mtg' ? set.code?.toUpperCase() : set.series !== set.name && set.series;
  return (
    <>
      <What Icon={Library} name={set.name} words={words} cell={cell}>{facts([about, set.total > 0 && t('cards.nCards', { count: set.total })])}</What>
      <div {...cell} className="finder-right">{set.total > 0 && t('finder.ofTotal', { n: set.have || 0, total: set.total })}</div>
    </>
  );
}

function PlaceRow({ row: { place }, words, cell }) {
  const { t } = useT();
  const type = containerTypeKey(place.type);
  return (
    <>
      <What Icon={Box} name={place.name} words={words} cell={cell}>{type ? t(`container.type.${type}`) : place.type}</What>
      <div {...cell} className="finder-right">{place.room > 0 ? t('finder.ofTotal', { n: place.cards, total: place.room }) : t('cards.nCards', { count: place.cards })}</div>
    </>
  );
}

function DeckRow({ row: { deck }, words, cell }) {
  const { t } = useT();
  return <What Icon={Swords} name={deck.name} words={words} cell={cell}>{t('finder.deckOf', { count: deck.cards })}</What>;
}

// A search made before.
function LineRow({ row, cell }) {
  const { t } = useT();
  return <What Icon={Clock} name={row.q} cell={cell}>{row.all > 0 && t('finder.lineFound', { have: row.have, all: row.all })}</What>;
}

function NameRow({ row, words, game, phone, cell }) {
  const { t } = useT();
  return (
    <>
      <What card={{ name: row.name, game, image_url: row.picture }} name={row.name} words={words} cell={cell}>
        {row.printings > 0 && t('finder.printings', { count: row.printings })}
      </What>
      <div {...cell} className="finder-right">
        {row.have > 0 && t('panel.have', { count: row.have })}
        {(phone || row.of) && <ChevronRight size={18} aria-hidden="true" />}
      </div>
    </>
  );
}

function GameRow({ row, cell }) {
  const { t } = useT();
  return <What Icon={Layers} name={gameLabel(row.game)} cell={cell}>{t('cards.nCards', { count: row.cards })}</What>;
}

const BODY = { own: OwnRow, card: CardRow, printing: CardRow, set: SetRow, place: PlaceRow, deck: DeckRow, line: LineRow, name: NameRow, game: GameRow };

// What a row says, by its kind (utils/finder.js).
export function RowBody({ row, ...context }) {
  const Body = BODY[row.kind];
  return <Body row={row} {...context} />;
}

const CELL = { role: 'gridcell' };

// One line of the panel. `id` is what the box names as the chosen one: the box keeps
// the focus and has the keys (Finder.jsx), so a row is only ever pressed with a
// pointer. `current` is the name whose printings are shown. The rest is what every row
// needs, but for one that says itself what it is `of`.
export default function FinderRow({ id, row, chosen, current, onOpen, actions, offline, ...context }) {
  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
    <div id={id} role="row" aria-selected={chosen} className={`finder-row finder-row--${row.kind}${current ? ' is-current' : ''}`} onClick={() => onOpen(row)}>
      <RowBody row={row} cell={CELL} {...context} {...row.of} />
      {row.card && <div role="gridcell" className="finder-act"><CountOrAdd row={row} actions={actions} offline={offline} tabIndex={-1} /></div>}
    </div>
  );
}
