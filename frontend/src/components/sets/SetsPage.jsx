import { memo, useState } from 'react';
import SetView from './SetView';
import SetsOverview from './SetsOverview';
import { useOneGame } from '../../utils/currentGame';
import { useAdoptGame } from '../../utils/useAdoptGame';
import { setTabParam, useTabParam } from '../../utils/router';
import { parseSetParam, setParam } from '../../utils/routes';

// The Sets tab: a game's sets, and one set open (/sets/:game/:set[/:lang]). The address
// says which, so a link opens a set and Back leaves it. `nav` is App's cardNav, and
// `onUpdate` tells the other tabs the cards changed.
function SetsPage({ active = true, statsTrigger, nav, onUpdate, showToast, onProposeTrade, onViewTrade }) {
  const route = parseSetParam(useTabParam('sets'));
  const [here, pickGame] = useOneGame();
  // "What's missing" opens a set on the cards that are; anything else on all of them.
  const [asked, setAsked] = useState(null);
  useAdoptGame(active, route?.game || null, 'set');

  if (route) {
    const at = setParam(route);
    return (
      <SetView key={at} active={active} game={route.game} set={route.set} lang={route.lang} show={asked?.at === at ? asked.show : 'all'} statsTrigger={statsTrigger}
        nav={nav} onUpdate={onUpdate} showToast={showToast} onProposeTrade={onProposeTrade} onViewTrade={onViewTrade} />
    );
  }
  const open = (set, show = 'all') => {
    const at = setParam({ game: here, set: set.id, lang: set.lang });
    setAsked({ at, show });
    setTabParam('sets', at);
  };
  return <SetsOverview key={here} active={active} game={here} onGame={pickGame} statsTrigger={statsTrigger} onOpen={open} />;
}

// Memoized: App re-renders on every toast, and its props here are stable.
export default memo(SetsPage);
