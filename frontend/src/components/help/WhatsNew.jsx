import { useEffect } from 'react';
import { ArrowLeftRight, CloudOff, Gamepad2, Undo2, House, Layers, Palette, PanelRight, Search, Users } from 'lucide-react';
import { navigate } from '../../utils/router';
import { routePath } from '../../utils/routes';
import { showsTab } from '../../utils/friendsStatus';
import { useFriendsStatus } from '../../utils/useFriendsStatus';
import { newsSeen } from '../../utils/whatsNew';
import { useT } from '../../utils/i18n';

const NEW = [
  ['game', Gamepad2], ['search', Search], ['home', House, routePath('dashboard')], ['cards', Layers, routePath('collection')], ['card', PanelRight],
  ['undo', Undo2, routePath('collection', 'trash')], ['offline', CloudOff],
  ['look', Palette, routePath('settings')],
  ['trades', ArrowLeftRight, routePath('trades')], ['friends', Users, routePath('friends')],
];
// What had another name or another place, and where it is now.
const MOVED = [
  ['dashboard', 'nav.home', routePath('dashboard')],
  ['collection', 'nav.cards', routePath('collection')],
  ['browse', 'nav.sets', routePath('sets')],
  ['decks', 'nav.decks', routePath('deckbuilder')],
  ['add', 'news.nowAdd', '/add'],
  ['wishlist', 'news.nowCards', routePath('collection', 'wishlist')],
  ['trash', 'news.nowTrash', routePath('collection', 'trash')],
  ['trades', 'nav.trades', routePath('trades')],
  ['settings', 'news.nowSettings', routePath('settings')],
  ['admin', 'account.people', routePath('admin')],
];

// What is new, and where the things are that moved. Each leads there.
export default function WhatsNew({ admin, onClose }) {
  const { t } = useT();
  const friends = useFriendsStatus();
  useEffect(() => { newsSeen(); }, []);
  const go = (path) => { onClose(); navigate(path); };
  const row = (inside, path, key) => (path
    ? <button key={key} type="button" className="account-row" onClick={() => go(path)}>{inside}</button>
    : <div key={key} className="account-row">{inside}</div>);
  return (
    <>
      <div className="help-rows">
        {NEW.filter(([key]) => showsTab(friends.mode, key)).map(([key, Icon, path]) => row(
          <><Icon size={18} aria-hidden="true" /><span className="account-row-name"><b>{t(`news.${key}`)}</b><small>{t(`news.${key}Hint`)}</small></span></>, path, key,
        ))}
      </div>
      <section className="help-moved">
        <h3>{t('news.moved')}</h3>
        <dl>
          {MOVED.filter(([key]) => key !== 'admin' || admin).map(([key, now, path]) => (
            <div key={key}>
              <dt>{t(`news.was.${key}`)}</dt>
              <dd><button type="button" className="finder-link" onClick={() => go(path)}>{t(now)}</button></dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
