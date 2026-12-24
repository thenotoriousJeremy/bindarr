import { useId, useState } from 'react';
import GAME_TABLE from '../../../../shared/games.json' with { type: 'json' };
import { isDeviceMode } from '../../apiBase';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { ask } from '../../utils/ask';
import { useT } from '../../utils/i18n';
import { gameOptions } from '../../utils/games';
import { currencySymbol, getCurrency } from '../../utils/formatPrice';
import { sizeText } from '../../utils/friendsView';
import SettingsSwitch from '../settings/SettingsSwitch';
import PictureButtons from './PictureButtons';
import { Avatar } from './parts';

// Every game there is, also one this build leaves out (utils/games.js): turning one off
// must not turn off another that has no box here.
const ALL_GAMES = GAME_TABLE.map(game => game.value);

function Games({ games, onSave }) {
  const { t } = useT();
  const on = games || ALL_GAMES;
  const toggle = (game) => {
    const next = on.includes(game) ? on.filter(value => value !== game) : [...on, game];
    onSave({ games: ALL_GAMES.every(value => next.includes(value)) ? null : next });
  };
  return (
    <fieldset className="friend-fieldset">
      <legend>{t('friends.games')}</legend>
      <div className="friend-checks">
        {gameOptions().map(game => (
          <label key={game.value}>
            <input type="checkbox" checked={on.includes(game.value)} onChange={() => toggle(game.value)} /> <span>{game.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// When a card is worth enough that its owner wants to be asked first: never, always, or
// above an amount, in the currency they were using when they set it.
function AskOver({ profile, onSave }) {
  const { t } = useT();
  const field = useId();
  const { ask_over: limit, ask_currency: currency } = profile;
  const [choice, setChoice] = useState(limit === null ? 'never' : limit === 0 ? 'always' : 'over');
  const [amount, setAmount] = useState(limit ? String(limit) : '');
  const money = limit ? currency : getCurrency();
  const value = Number(amount.replace(',', '.'));

  const choose = (next) => {
    setChoice(next);
    if (next !== 'over') onSave({ ask_over: next === 'never' ? null : 0 });
  };
  const saveAmount = (e) => {
    e.preventDefault();
    if (value > 0) onSave({ ask_over: value, ask_currency: money });
  };
  return (
    <form className="form-group" onSubmit={saveAmount}>
      <label htmlFor={field}>{t('friends.askFirst')}</label>
      <div className="friend-inline">
        <select id={field} className="select-control" value={choice} onChange={(e) => choose(e.target.value)}>
          <option value="never">{t('friends.askNever')}</option>
          <option value="over">{t('friends.askOver')}</option>
          <option value="always">{t('friends.askAlways')}</option>
        </select>
        {choice === 'over' && (
          <>
            <span aria-hidden="true">{currencySymbol(money)}</span>
            <input
              className="input-control friend-amount" inputMode="decimal" value={amount} aria-label={`${t('friends.askOver')} (${money})`}
              onChange={(e) => setAmount(e.target.value)}
            />
            <button type="submit" className="btn btn-secondary" disabled={!(value > 0)}>{t('common.save')}</button>
          </>
        )}
      </div>
      <span className="friend-hint">{t('friends.askHint')}</span>
    </form>
  );
}

// What friends may look at whenever they like (backend/src/friends/shelf.js). Nothing, until
// its owner says so.
const SHELVES = ['collection', 'trade', 'storage', 'wishlist'];
function Opens({ opens, onSave }) {
  const { t } = useT();
  return (
    <fieldset className="friend-fieldset">
      <legend>{t('friends.opens')}</legend>
      <div className="friend-checks">
        {SHELVES.map(key => (
          <label key={key}>
            <input type="checkbox" checked={opens.includes(key)} onChange={() => onSave({ opens: opens.includes(key) ? opens.filter(other => other !== key) : [...opens, key] })} />
            <span>{t(`friends.shelf.${key}`)}</span>
          </label>
        ))}
      </div>
      <p className="friend-hint">{t('friends.opensHint')}</p>
    </fieldset>
  );
}

// Clearing what was posted, and what was received.
function Clear({ act }) {
  const { t } = useT();
  const button = (key, path) => (
    <button
      type="button" className="btn btn-secondary"
      onClick={async () => await ask({ title: t(`friends.clear.ask${key}`), text: t(`friends.clear.ask${key}Text`), yes: t(key === 'Posts' ? 'common.delete' : 'friends.clear.yes') }) && act(() => sendJson(path, 'DELETE'), `friends.clear.done${key}`)}
    >
      {t(`friends.clear.${key}`)}
    </button>
  );
  return (
    <section>
      <h4>{t('friends.clear.title')}</h4>
      <div className="friend-buttons">
        {button('Posts', '/api/friends/posts')}
        {button('Feed', '/api/friends/feed')}
      </div>
      <p className="friend-hint">{t('friends.clear.hint')}</p>
    </section>
  );
}

// Where friends' Bindarrs find this one, and whether it answers there.
function Address({ address, showToast }) {
  const { t } = useT();
  const [checking, setChecking] = useState(false);
  const [found, setFound] = useState(null);   // { answers, problem } once checked
  const check = async () => {
    setChecking(true);
    setFound(null);
    try {
      setFound((await sendJson('/api/friends/check-address', 'POST')).data);
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
    }
    setChecking(false);
  };
  const said = !found ? 'friends.addressHint'
    : found.answers ? 'friends.addressAnswers'
      : found.problem === 'certificate' ? 'friends.addressCertificate' : 'friends.addressSilent';
  return (
    <section>
      <h4>{t('friends.address')}</h4>
      {!address ? <p className="friend-hint">{t(isDeviceMode() ? 'friends.addressPhone' : 'friends.addressNone')}</p> : (
        <>
          <div className="friend-inline">
            <code>{address}</code>
            <button type="button" className="btn btn-secondary" onClick={check} disabled={checking}>{t('friends.check')}</button>
          </div>
          <p className="friend-hint" role="status">{t(said)}</p>
          {address.startsWith('http:') && <p className="friend-hint">{t('friends.addressHttp')}</p>}
        </>
      )}
    </section>
  );
}

// What one shares and with whom. Every control saves by itself.
export default function FriendSettings({ data, onSave, onTurnOff, act, showToast }) {
  const { t, locale } = useT();
  const field = useId();
  const { profile, address, mode, holding } = data;
  const [name, setName] = useState(profile.name);
  // Nobody here to be found by: a phone, or a server whose admin turned that off.
  const alone = isDeviceMode() || data.members === false;

  return (
    <div className="friend-panel">
      <div className="friend-inline">
        <Avatar name={profile.name} picture={profile.picture} large />
        <PictureButtons picture={profile.picture} act={act} showToast={showToast} />
      </div>
      <form className="form-group" onSubmit={async (e) => { e.preventDefault(); if (await onSave({ name })) showToast(t('common.saved')); }}>
        <label htmlFor={field}>{t('friends.name')}</label>
        <div className="friend-inline">
          <input id={field} className="input-control" value={name} maxLength={40} required autoComplete="off" onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn btn-secondary" disabled={!name.trim() || name === profile.name}>{t('common.save')}</button>
        </div>
      </form>

      <Opens opens={profile.opens} onSave={onSave} />
      <Games games={profile.games} onSave={onSave} />
      <SettingsSwitch label={t('friends.shareTrades')} hint={t('friends.shareTradesHint')} checked={profile.share_trades} onChange={(share_trades) => onSave({ share_trades })} />
      <AskOver profile={profile} onSave={onSave} />
      {!alone && <SettingsSwitch label={t('friends.listed')} hint={t('friends.listedHint')} checked={profile.listed} onChange={(listed) => onSave({ listed })} />}
      {!alone && profile.listed && <SettingsSwitch label={t('friends.openHere')} hint={t('friends.openHereHint')} checked={profile.open_here} onChange={(open_here) => onSave({ open_here })} />}

      {mode === 'on' && <Address address={address} showToast={showToast} />}
      {mode === 'on' && address && (
        <>
          <SettingsSwitch label={t('friends.carries')} hint={t('friends.carriesHint')} checked={profile.carries} onChange={(carries) => onSave({ carries })} />
          {holding?.count > 0 && <p className="friend-hint">{t('friends.holding', { count: holding.count, size: sizeText(holding.bytes, locale) })}</p>}
        </>
      )}

      <Clear act={act} />
      <section>
        <button type="button" className="btn btn-danger" onClick={onTurnOff}>{t('friends.turnOff')}</button>
      </section>
    </div>
  );
}
