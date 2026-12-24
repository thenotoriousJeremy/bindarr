import { ArrowLeftRight, Bookmark, Heart, Inbox, Layers, ListChecks, Plus, Search, Star, Trash2 } from 'lucide-react';
import { formatCount } from '../../utils/translate';
import { useT } from '../../utils/i18n';

function Group({ title, onAdd, addLabel, children }) {
  return (
    <section>
      <h3>
        <span>{title}</span>
        {onAdd && <button type="button" className="finder-tool" onClick={onAdd} aria-label={addLabel} title={addLabel}><Plus size={18} aria-hidden="true" /></button>}
      </h3>
      <ul>{children}</ul>
    </section>
  );
}

// Everything the Cards page can show, each with how many there are: beside the cards, or
// on a phone the sheet its heading opens. `at` is the part of the address that is open,
// and `counts` those of the pages whose numbers are known (utils/cardsView.js).
export default function CardsSide({ at, counts, lists, tags, views, searches = [], onOpen, onSearch, onNewList, onTags }) {
  const { t } = useT();
  const entry = (to, name, face, count) => (
    <li key={to || 'all'}>
      <button type="button" className="cards-entry" aria-current={(at || '') === to ? 'page' : undefined} onClick={() => onOpen(to || null)}>
        {face}
        <span>{name}</span>
        {count != null && <span className="cards-entry-n">{formatCount(count)}</span>}
      </button>
    </li>
  );
  const icon = (Icon) => <Icon size={18} aria-hidden="true" />;
  return (
    <>
      <ul>
        {entry('', t('cards.all'), icon(Layers), counts.all)}
        {entry('unsorted', t('cards.unsorted'), icon(Inbox), counts.unsorted)}
        {entry('for-trade', t('cards.trade'), icon(ArrowLeftRight), counts.trade)}
        {entry('favorites', t('cards.favorites'), icon(Star), counts.favorites)}
      </ul>
      <Group title={t('nav.lists')} onAdd={onNewList} addLabel={t('lists.newList')}>
        {entry('wishlist', t('wishlist.defaultName'), icon(Heart), counts.wishlist)}
        {lists.map(l => entry(`lists/${l.id}`, l.name, icon(ListChecks), l.summary.wanted))}
      </Group>
      <Group title={t('tags.title')} onAdd={onTags} addLabel={t('cards.changeTags')}>
        {tags.map(tag => entry(`tags/${tag.id}`, tag.name, <i className="cards-dot" style={{ background: tag.color }} />, counts.tags?.get(tag.id)))}
      </Group>
      {views.length + searches.length > 0 && (
        <Group title={t('views.title')}>
          {views.map(v => entry(`views/${v.id}`, v.name, icon(Bookmark), counts.views?.get(v.id)))}
          {searches.map(v => <li key={v.id}><button type="button" className="cards-entry" onClick={() => onSearch(v.config.find)}>{icon(Search)}<span>{v.name}</span></button></li>)}
        </Group>
      )}
      <ul>{entry('trash', t('trash.title'), icon(Trash2), counts.trash)}</ul>
    </>
  );
}
