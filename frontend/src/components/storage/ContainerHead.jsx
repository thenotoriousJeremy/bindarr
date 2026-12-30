import { useState } from 'react';
import { ArrowLeft, ArrowUpDown, BookOpen, Ellipsis, GalleryHorizontal, Image as ImageIcon, Inbox, LayoutGrid, Lock, LockOpen, Minus, MousePointerClick, Move, Plus, RectangleVertical, Settings, Trash2, Users } from 'lucide-react';
import CopyBar from '../cards/CopyBar';
import ShareDialog from '../friends/ShareDialog';
import MenuButton from '../MenuButton';
import { SelectHead } from '../SelectionBar';
import { useWorth } from './useWorth';
import { useCurrentGame } from '../../utils/currentGame';
import { formatCount } from '../../utils/translate';
import { useFriendsStatus } from '../../utils/useFriendsStatus';
import { usePhone } from '../../utils/useMediaQuery';
import { useT } from '../../utils/i18n';
import { collectionOf } from '../../utils/sharedCollection';

// The head of an open binder or box: what it holds and is worth, Arrange, Select and its
// menu; below it, what can be done with the cards picked inside. `shownCards` are those of
// its cards that are in sight, the ones Select all takes. `looks` are the ways to show it,
// [{ key, on, pick }].
export default function ContainerHead({
  location, locations, cards, shownCards, isBinder, isCustom, looks, onArtwork,
  moveMode, onArrange, storage, looseCount, pileOpen, onPile, cardScale, setCardScale,
  onAddCompartment, onResort, onSettings, onToggleLock, onDelete, onBulkEdited, onUp, showToast,
  // Buttons as icons alone, as on a phone.
  compact = false,
  // What the planned cards still to buy would cost, { currency: amount }.
  toBuy,
}) {
  const { t } = useT();
  const small = usePhone() || compact;
  const game = useCurrentGame();
  const friends = useFriendsStatus();
  const worthOf = useWorth();
  const worth = worthOf(location);
  const buy = worthOf({ worth: toBuy });
  const [sharing, setSharing] = useState(false);
  const locked = !!location.locked;
  const held = location.total_cards || 0;
  const kind = isBinder ? 'Binder' : 'Box';
  const LOOKS = { pages: BookOpen, single: RectangleVertical, shelf: LayoutGrid, flip: GalleryHorizontal, all: LayoutGrid };
  const amount = { count: formatCount(held), capacity: formatCount(location.total_capacity || 0), worth };

  const groups = [
    { items: [
      { key: 'settings', Icon: Settings, label: t('settings.title'), hint: t('places.menu.settingsHint'), disabled: locked, onSelect: onSettings },
      { key: 'resort', Icon: ArrowUpDown, label: t('places.menu.order'), hint: isCustom ? undefined : t('places.menu.orderHint'), disabled: locked || held === 0 || (isCustom && !!collectionOf()), onSelect: onResort },
      { key: 'add', Icon: Plus, label: t(isBinder ? 'places.menu.addPage' : 'places.menu.addRow'), disabled: locked, onSelect: () => onAddCompartment() },
    ] },
    { label: t('common.view'), items: looks.map(({ key, on, pick }) => ({ key, Icon: LOOKS[key], label: t(`places.look.${key}`), checked: on, onSelect: pick })) },
    { items: [
      ...(onArtwork ? [{ key: 'art', Icon: ImageIcon, label: t('binderArt.open'), hint: t('places.menu.artHint'), onSelect: onArtwork }] : []),
      ...(friends.on ? [{ key: 'share', Icon: Users, label: t('friends.share.fromStorage'), disabled: held === 0, onSelect: () => setSharing(true) }] : []),
      { key: 'lock', Icon: locked ? LockOpen : Lock, label: t(locked ? 'places.menu.unlock' : 'places.menu.lock'), hint: t('loc.lockMenuHint'), onSelect: onToggleLock },
    ] },
    { items: [{ key: 'delete', Icon: Trash2, label: t(`places.menu.delete${kind}`), hint: held > 0 ? t('places.menu.cardsGo', { count: held }) : undefined, disabled: locked, danger: true, onSelect: onDelete }] },
  ];
  const tool = (key, Icon, label, props) => (
    <button key={key} type="button" className={small ? 'finder-tool' : 'finder-chip'} aria-label={small ? label : undefined} {...props}><Icon size={small ? 20 : 16} aria-hidden="true" />{!small && ` ${label}`}</button>
  );

  return (
    <>
      <button type="button" className="finder-link sets-back" onClick={onUp}><ArrowLeft size={16} aria-hidden="true" /> {t('nav.storage')}</button>
      <div className="cards-head">
        <div className="cards-title"><h2>{location.name}</h2><p>{t(worth ? 'places.holdsWorth' : 'page.fill', amount)}{buy && ` · ${t('planned.toBuy', { price: buy })}`}</p></div>
        <div className="cards-tools">
          {setCardScale && [[-0.2, Minus, 'loc.decreaseCardScale', cardScale <= 0.6], [0.2, Plus, 'loc.increaseCardScale', cardScale >= 2.5]].map(([by, Icon, label, off]) => (
            <button key={label} type="button" className="finder-tool" disabled={off} onClick={() => setCardScale(scale => +(scale + by).toFixed(1))} aria-label={t(label)} title={t(label)}><Icon size={18} aria-hidden="true" /></button>
          ))}
          {(looseCount > 0 || pileOpen || moveMode) && tool('pile', Inbox, t('places.pile', { n: formatCount(looseCount) }), { 'aria-pressed': pileOpen, onClick: onPile })}
          {isCustom && !storage.selectMode && tool('arrange', Move, t(moveMode ? 'common.done' : 'loc.arrange'), {
            'aria-pressed': moveMode, disabled: locked, onClick: onArrange, title: t(locked ? 'loc.isLocked' : 'loc.arrangeHint'),
          })}
          {!moveMode && held > 0 && tool('select', MousePointerClick, t(storage.selectMode ? 'common.done' : 'collection.select'), {
            'aria-pressed': storage.selectMode, disabled: locked, title: t(locked ? 'loc.isLocked' : 'loc.selectHint'),
            onClick: () => (storage.selectMode ? storage.exitSelectMode() : storage.setSelectMode(true)),
          })}
          <MenuButton label={t(`places.menu.of${kind}`)} buttonClassName={small ? 'finder-tool' : 'finder-chip'} groups={groups} iconSize={16}>
            <Ellipsis size={small ? 20 : 16} aria-hidden="true" />{!small && ` ${t(`places.menu.of${kind}`)}`}
          </MenuButton>
        </div>
      </div>
      {sharing && <ShareDialog location={location} onClose={() => setSharing(false)} showToast={showToast} />}
      {storage.selectMode && (
        <>
          <SelectHead small count={storage.selectedIds.size} total={shownCards.length} onAll={() => storage.setSelectedIds(new Set(shownCards.map(c => c.entry_id)))} />
          <CopyBar picks={storage} rows={cards} places={locations} here={location.id} game={game} showToast={showToast} onChanged={onBulkEdited} />
        </>
      )}
    </>
  );
}
