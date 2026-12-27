import { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Layers, SlidersHorizontal } from 'lucide-react';
import HeaderMenu from './HeaderMenu';
import GamesDialog from './GamesDialog';
import { useCurrentGame, useShownGames } from '../utils/currentGame';
import { switchGame } from '../utils/switchGame';
import { gameLabel, showsWorth } from '../utils/games';
import { getCurrency, priceText } from '../utils/formatPrice';
import { useApi } from '../utils/useApi';
import { useT } from '../utils/i18n';

const NONE = { cards: 0, value: 0 };

// The games to choose from, each with what the collection holds of it.
function Games({ game, shown, entry, onPick, onChoose }) {
  const { t } = useT();
  const { data } = useApi(`/api/stats/networth?currency=${getCurrency()}`);
  const of = (g) => data?.byGame && (data.byGame[g] || NONE);
  const all = data?.byGame && shown.map(of).reduce((sum, x) => ({ cards: sum.cards + x.cards, value: sum.value + x.value }), NONE);
  // No currency: the prices are in several, with no rates to add them up by.
  const counted = (g, x) => x && (
    <span className="game-row-count">{t('cards.nCards', { count: x.cards })}{x.cards > 0 && data.currency && showsWorth(g, x.value) && <><br />{priceText(x.value, data.currency)}</>}</span>
  );
  const row = (value, name, numbers, look) => {
    const on = value === game;
    const props = entry('menuitemradio');
    return (
      <button key={value || 'all'} type="button" {...look} {...props} {...(props.role ? { 'aria-checked': on } : { 'aria-current': on || undefined })} onClick={() => onPick(value)}>
        {!value && <Layers size={20} aria-hidden="true" />}
        <span className="game-row-name">{name}</span>
        {counted(value, numbers)}
        <span className="game-row-mark">{on && <Check size={22} strokeWidth={3} aria-hidden="true" />}</span>
      </button>
    );
  };
  return (
    <>
      {shown.map(g => row(g, gameLabel(g, true), of(g), { className: 'game-row', 'data-game': g }))}
      <hr />
      {row('', t('game.all'), all, { className: 'game-row game-row--plain' })}
      <hr />
      <button type="button" className="game-row game-row--plain game-row--choose" {...entry()} onClick={onChoose}>
        <SlidersHorizontal size={20} aria-hidden="true" />
        <span className="game-row-name">{t('game.choose')}</span>
      </button>
    </>
  );
}

// The name at the top of every page is the game the app is in. Pressed, it offers the
// other games, All games, and which games to show at all. With one game shown there is
// nothing to choose, and it is the app's name.
export default function GameMenu({ user, onUpdateUser, showToast }) {
  const { t } = useT();
  const game = useCurrentGame();
  const shown = useShownGames();
  const [choosing, setChoosing] = useState(false);
  const name = game ? gameLabel(game, true) : t('game.all');
  return (
    <>
      {shown.length < 2 ? 'Bindarr' : (
        <HeaderMenu
          title={t('game.menu')}
          dim
          className="game-menu"
          button={{ className: 'game-button', 'aria-label': t('game.change', { game: name }), title: t('game.menu') }}
          face={(open) => <><strong>{name}</strong>{open ? <ChevronUp size={18} aria-hidden="true" /> : <ChevronDown size={18} aria-hidden="true" />}</>}
        >
          {(entry, close) => (
            <Games game={game} shown={shown} entry={entry}
              onPick={(value) => { close(true); switchGame(value); }}
              onChoose={() => { close(true); setChoosing(true); }} />
          )}
        </HeaderMenu>
      )}
      {choosing && <GamesDialog user={user} onUpdateUser={onUpdateUser} showToast={showToast} onClose={() => setChoosing(false)} />}
    </>
  );
}
