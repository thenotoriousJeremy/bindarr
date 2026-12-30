import { useEffect } from 'react';
import { ArrowLeftRight, Ban, Bell, BellOff, Flag, Newspaper, Pencil, RefreshCw, UserMinus, UserPlus } from 'lucide-react';
import { sendJson } from '../../utils/request';
import { ask, askText } from '../../utils/ask';
import { useT } from '../../utils/i18n';
import { fillParts } from '../../utils/translate';
import { isOffline } from '../../utils/offline';
import { isDeviceMode } from '../../apiBase';
import { CONTACT_EMAIL } from '../../utils/repo';
import { contactOf } from '../../utils/friendsView';
import ActionMenu from './ActionMenu';
import FollowCard from './FollowCard';
import PeopleHere from './PeopleHere';
import { Ago, AvatarLink } from './parts';

const hostOf = (address) => { try { return new URL(address).host; } catch { return address; } };

// Where a friend is and how it is going with them, in one line.
function Contact({ friend }) {
  const { t } = useT();
  const how = contactOf(friend);
  const at = (key, when) => <span key={key}>{fillParts(t(key), { when: <Ago key="when" at={when} /> })}</span>;
  const byMail = friend.by_mail && (!friend.last || friend.by_mail > friend.last);
  const host = friend.address && <span key="host">{hostOf(friend.address)}</span>;
  if (friend.status === 'blocked') return <div className="friend-row-status">{host}</div>;
  const said = [
    host,
    // 'ok' is said by when they were last in contact.
    how !== 'ok' && !(how === 'never' && byMail) && (
      <span key={how} className={how === friend.problem ? 'friend-problem' : undefined}>
        {t(friend.status === 'asked' && how === 'never' ? (friend.address ? 'friends.contact.asked' : 'friends.contact.noAddress') : `friends.contact.${how}`)}
      </span>
    ),
    friend.last && !friend.here && at('friends.lastContact', friend.last),
    byMail && at('friends.byMail', friend.by_mail),
    friend.muted && <span key="muted">{t('friends.muted')}</span>,
  ].filter(Boolean);
  return <div className="friend-row-status">{said}</div>;
}

function Row({ friend, onOpen, children }) {
  return (
    <li className="friend-row">
      <AvatarLink name={friend.name} picture={friend.picture} onClick={onOpen && (() => onOpen(friend))} />
      <div className="friend-row-who">
        <div className="friend-row-name">{onOpen ? <button type="button" className="friend-name" onClick={() => onOpen(friend)}>{friend.name}</button> : friend.name}{friend.nickname && <span> ({friend.own_name})</span>}</div>
        <Contact friend={friend} />
      </div>
      <div className="friend-row-actions">{children}</div>
    </li>
  );
}

function Group({ title, friends, onOpen, children }) {
  return friends.length > 0 && (
    <section>
      <h3 className="friend-group">{title}</h3>
      <ul className="friend-rows">{friends.map(friend => <Row key={friend.id} friend={friend} onOpen={onOpen}>{children(friend)}</Row>)}</ul>
    </section>
  );
}

// Everybody: who asks to be a friend, friends, who has not answered yet, and who is blocked.
// Read again every half minute while it is open, since how each was last reached changes
// without there being any news.
export default function FriendList({ data, active, refetch, act, onBlock, onVisit, onTrade, onAdd, onAdded, onCalled, showToast }) {
  const { t } = useT();
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => { if (!document.hidden && !isOffline()) refetch(); }, 30 * 1000);
    return () => clearInterval(timer);
  }, [active, refetch]);

  const by = (status) => data.friends.filter(friend => friend.status === status);
  const url = (friend, what = '') => `/api/friends/people/${friend.id}${what}`;
  const edit = (friend, changes, said) => act(() => sendJson(url(friend), 'PUT', changes), said, { name: friend.name });
  const drop = (friend, said) => act(() => sendJson(url(friend), 'DELETE'), said, { name: friend.name });
  const rename = async (friend) => {
    const name = await askText({ title: t('friends.renamePrompt', { name: friend.own_name }), label: t('common.name'), value: friend.nickname || friend.own_name, optional: true, yes: t('common.save') });
    if (name !== null) edit(friend, { nickname: name.trim() === friend.own_name ? '' : name });
  };
  const call = async (friend) => {
    if (await act(() => sendJson(url(friend, '/call'), 'POST'), 'friends.calling', { name: friend.name })) onCalled(friend);
  };

  // Whoever runs the server hears of it. Nobody runs a phone on its own: there, by email.
  const report = async (friend) => {
    if (isDeviceMode()) {
      const text = t('friends.reportPersonAlone', { address: CONTACT_EMAIL });
      if (await ask({ title: t('friends.reportName', { name: friend.name }), text, yes: t('friends.writeEmail'), safe: true })) window.location.href = `mailto:${CONTACT_EMAIL}`;
      return;
    }
    const reason = await askText({ title: t('friends.reportName', { name: friend.name }), text: t('friends.trade.reportPrompt'), label: t('friends.reportReason'), optional: true, yes: t('friends.report') });
    if (reason !== null) act(() => sendJson(url(friend, '/report'), 'POST', { reason }), 'friends.personReported', { name: friend.name });
  };
  const reporting = (friend) => ({ key: 'report', label: t('friends.report'), Icon: Flag, danger: true, run: () => report(friend) });

  const menu = (friend) => [
    { key: 'posts', label: t('friends.seePosts'), Icon: Newspaper, run: () => onVisit({ friend: friend.id }) },
    { key: 'trade', label: t('friends.trade.ask'), Icon: ArrowLeftRight, run: () => onTrade(friend, []) },
    { key: 'rename', label: t('common.rename'), Icon: Pencil, run: () => rename(friend) },
    friend.muted
      ? { key: 'mute', label: t('friends.unmute'), Icon: Bell, run: () => edit(friend, { muted: false }, 'friends.nowUnmuted') }
      : { key: 'mute', label: t('friends.mute'), Icon: BellOff, run: () => edit(friend, { muted: true }, 'friends.nowMuted') },
    friend.address && { key: 'call', label: t('friends.call'), Icon: RefreshCw, run: () => call(friend) },
    { key: 'remove', label: t('friends.remove'), Icon: UserMinus, danger: true, run: async () => {
      if (await ask({ title: t('friends.askRemove', { name: friend.name }), text: t('friends.askRemoveText'), yes: t('common.remove') })) drop(friend, 'lists.removed');
    } },
    reporting(friend),
    { key: 'block', label: t('friends.block'), Icon: Ban, danger: true, run: () => onBlock(friend) },
  ];
  const button = (label, run, kind = 'secondary') => <button type="button" className={`btn btn-${kind}`} onClick={run}>{label}</button>;

  return (
    <>
      <Group title={t('friends.requests')} friends={by('asking')}>
        {friend => (
          <>
            {button(t('friends.accept'), () => act(() => sendJson(url(friend, '/accept'), 'POST'), 'friends.nowFriends', { name: friend.name }), 'primary')}
            {button(t('friends.decline'), () => drop(friend))}
            <ActionMenu label={t('deck.cardMenu', { name: friend.name })} items={[reporting(friend), { key: 'block', label: t('friends.block'), Icon: Ban, danger: true, run: () => onBlock(friend) }]} />
          </>
        )}
      </Group>
      <Group title={t('friends.addedYou')} friends={by('friends').filter(friend => friend.fresh)} onOpen={(friend) => onVisit({ friend: friend.id })}>
        {friend => (
          <>
            {button(t('friends.keep'), () => edit(friend, { fresh: false }), 'primary')}
            <ActionMenu label={t('deck.cardMenu', { name: friend.name })} items={menu(friend)} />
          </>
        )}
      </Group>
      <Group title={t('friends.view.people')} friends={by('friends').filter(friend => !friend.fresh)} onOpen={(friend) => onVisit({ friend: friend.id })}>
        {friend => <ActionMenu label={t('deck.cardMenu', { name: friend.name })} items={menu(friend)} />}
      </Group>
      <Group title={t('friends.asked')} friends={by('asked')}>
        {friend => button(t('common.cancel'), () => drop(friend))}
      </Group>
      <PeopleHere friends={data.friends} onAdded={onAdded} showToast={showToast} />
      {/* Whether to follow is asked once, on the feed (FollowOffer.jsx). */}
      {data.follow?.following && (
        <section>
          <h3 className="friend-group">{t('friends.follow.title')}</h3>
          <FollowCard follow={data.follow} onVisit={() => onVisit({ friend: data.follow.following })} onChanged={refetch} showToast={showToast} />
        </section>
      )}
      {data.invites > 0 && (
        <p className="friend-hint">
          {t('friends.openCodes', { count: data.invites })} <button type="button" className="friend-link" onClick={() => act(() => sendJson('/api/friends/invites', 'DELETE'), 'friends.codesCancelled')}>{t('friends.cancelCodes')}</button>
        </p>
      )}
      <Group title={t('friends.blocked')} friends={by('blocked')}>
        {friend => button(t('friends.unblock'), () => drop(friend, 'friends.nowUnblocked'))}
      </Group>
      {!data.friends.some(friend => friend.status !== 'blocked') && (
        <div className="friend-empty">
          <p>{t('friends.noFriends')}</p>
          <button type="button" className="btn btn-primary" onClick={onAdd}><UserPlus size={16} aria-hidden="true" /> {t('friends.add')}</button>
        </div>
      )}
    </>
  );
}
