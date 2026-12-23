import { Award, Camera, FileUp, Keyboard, Package, PackageOpen, PenLine, Plus, Search } from 'lucide-react';
import HeaderMenu from './HeaderMenu';
import { useCurrentGame } from '../utils/currentGame';
import { isGameEnabled, offersPrecons } from '../utils/games';
import { usePhone } from '../utils/useMediaQuery';
import { useT } from '../utils/i18n';

// Every way to add cards, in the order offered. On a phone the camera is first.
const WAYS = [
  ['find', Search], ['scan', Camera], ['rapid', Keyboard], ['slab', Award], ['import', FileUp], ['precon', PackageOpen], ['sealed', Package], ['custom', PenLine],
];

// "+ Add", in the header of every page: a menu of the ways to add cards. `onPick(way)`
// gets the first of a pair above. `ref` gives open().
export default function AddMenu({ ref, onPick }) {
  const { t } = useT();
  const phone = usePhone();
  const game = useCurrentGame();
  const offered = { precon: () => offersPrecons(game), custom: () => (game ? game === 'custom' : isGameEnabled('custom')) };
  const shown = WAYS.filter(([way]) => !offered[way] || offered[way]());
  const ways = phone ? [shown.find(([way]) => way === 'scan'), ...shown.filter(([way]) => way !== 'scan')] : shown;
  const title = t('addMenu.title');
  return (
    <HeaderMenu
      ref={ref}
      title={title}
      side="right"
      className="add-menu"
      button={{ className: 'btn btn-primary add-menu-button', 'aria-label': title, title }}
      face={() => <><Plus size={18} aria-hidden="true" /> <span>{t('common.add')}</span></>}
    >
      {(entry, close) => ways.map(([way, Icon]) => (
        <button key={way} type="button" className="add-way" {...entry()} onClick={() => { close(way !== 'find'); onPick(way); }}>
          <span className="add-way-icon"><Icon size={18} aria-hidden="true" /></span>
          <span><b>{t(`addMenu.${way}`)}</b><small>{t(way === 'find' && phone ? 'addMenu.findHintPhone' : `addMenu.${way}Hint`)}</small></span>
        </button>
      ))}
    </HeaderMenu>
  );
}
