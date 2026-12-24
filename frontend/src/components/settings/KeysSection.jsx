import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { ask } from '../../utils/ask';
import { useT } from '../../utils/i18n';
import { apiErrorText } from '../../utils/apiError';
import { sendJson, ApiError } from '../../utils/request';
import { readGradedPriceProvider } from '../../../../shared/gradedPriceProviders.mjs';
import KeyField from './KeyField';
import AccessKey from './AccessKey';

// Keys for outside services, and (on a server) the read-only key for reading
// this account from outside.
export default function KeysSection({ user, onUpdateUser, showToast, deviceMode, origin }) {
  const { t } = useT();
  // New values typed for the provider keys, not the saved ones -- the server never
  // sends those (see KeyField). Empty means "keep what is saved".
  const [tcgApiKey, setTcgApiKey] = useState('');
  const [psaToken, setPsaToken] = useState('');
  const [gradedKey, setGradedKey] = useState('');
  const [pokeinvestKey, setPokeinvestKey] = useState('');
  const [keysLoading, setKeysLoading] = useState(false);
  // Which service the card popup fetches a copy's value from
  // (shared/gradedPriceProviders.mjs). Saved as soon as it is picked, like the
  // switches; back to what it was if the save fails.
  const [gradedProvider, setGradedProvider] = useState(() => readGradedPriceProvider(user?.graded_price_provider));

  // One PUT for the provider keys. The keys are write-only, so it carries only the
  // ones typed into: an empty box means "keep the saved key", not "delete it".
  const typedKeys = Object.fromEntries(
    [['tcg_api_key', tcgApiKey], ['psa_api_token', psaToken], ['graded_price_api_key', gradedKey], ['pokeinvest_api_key', pokeinvestKey]]
      .filter(([, value]) => value.trim())
  );
  const putKeys = async (keys, okMessage) => {
    setKeysLoading(true);
    try {
      const { data } = await sendJson('/api/auth/settings', 'PUT', keys);
      onUpdateUser(data.user);
      // Typed keys are saved now; the boxes go back to "replace".
      if ('tcg_api_key' in keys) setTcgApiKey('');
      if ('psa_api_token' in keys) setPsaToken('');
      if ('graded_price_api_key' in keys) setGradedKey('');
      if ('pokeinvest_api_key' in keys) setPokeinvestKey('');
      showToast(t(okMessage));
    } catch (err) {
      console.error(err);
      showToast(err.body?.error || t('common.errSave'), { error: true });
    } finally {
      setKeysLoading(false);
    }
  };

  const handleSaveKeys = (e) => {
    e.preventDefault();
    if (Object.keys(typedKeys).length) putKeys(typedKeys, 'common.saved');
  };

  // Removing a key is deliberate, and it cannot be undone from here -- the saved
  // value is not shown anywhere to copy back.
  const handleClearKey = async (field) => {
    if (!await ask({ title: t('settings.askKeyClear'), text: t('settings.askKeyClearText'), yes: t('common.remove') })) return;
    putKeys({ [field]: '' }, 'settings.keyCleared');
  };

  // The price service a copy's value is fetched from. Its own save, at once, as
  // the switches above do: it is a choice, not a key to type in first.
  const handleGradedProvider = async (next) => {
    const before = gradedProvider;
    setGradedProvider(next);
    setKeysLoading(true);
    try {
      const { data } = await sendJson('/api/auth/settings', 'PUT', { graded_price_provider: next });
      onUpdateUser(data.user);
      showToast(t('common.saved'));
    } catch (err) {
      console.error(err);
      setGradedProvider(before);
      showToast(err instanceof ApiError ? apiErrorText(t, err.body, 'common.errSave') : t('common.errSave'), { error: true });
    } finally {
      setKeysLoading(false);
    }
  };

  return (
    <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
        <KeyRound size={20} style={{ color: 'var(--accent-blue)' }} />
        <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('settings.keysTitle')}</h3>
      </div>

      {/* One form and one save for every key: they are all "keys for outside
          services", and a save each was a round trip each to set up an
          account once. */}
      <form onSubmit={handleSaveKeys} style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
        {/* Only a server can be set to pokemontcg.io. */}
        {(!deviceMode || user?.has_tcg_api_key) && (
          <KeyField
            id="settings-tcg-api-key" label={t('settings.apiKeyTitle')} hint={t('settings.apiKeyIntro')}
            link="https://dev.pokemontcg.io" linkLabel={t('settings.apiKeyGetOne')}
            configured={!!user?.has_tcg_api_key} onClear={() => handleClearKey('tcg_api_key')}
            value={tcgApiKey} onChange={setTcgApiKey} disabled={keysLoading} t={t}
            placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
          />
        )}
        <KeyField
          id="settings-psa-token" label={t('settings.psaTokenTitle')} hint={t('settings.psaTokenIntro')}
          link="https://www.psacard.com/publicapi/documentation" linkLabel={t('settings.psaTokenGetOne')}
          configured={!!user?.has_psa_api_token} onClear={() => handleClearKey('psa_api_token')}
          value={psaToken} onChange={setPsaToken} disabled={keysLoading} t={t}
        />
        {/* Two services value a copy from its sales, each on its own key; the
            card popup asks the one picked here. PokemonPriceTracker stays the
            default, so an account that never picks keeps what it had. */}
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label htmlFor="settings-graded-source">{t('settings.gradedSourceTitle')}</label>
          <select
            id="settings-graded-source"
            className="select-control"
            value={gradedProvider}
            onChange={(e) => handleGradedProvider(e.target.value)}
            disabled={keysLoading}
          >
            <option value="pokemonpricetracker">{t('settings.gradedSourcePpt')}</option>
            <option value="pokeinvest">{t('settings.gradedSourcePokeinvest')}</option>
          </select>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem', lineHeight: 1.45 }}>
            {t('settings.gradedSourceHint')}
          </div>
        </div>
        <KeyField
          id="settings-graded-key" label={t('settings.gradedKeyTitle')} hint={t('settings.gradedKeyIntro')}
          link="https://www.pokemonpricetracker.com/api" linkLabel={t('settings.gradedKeyGetOne')}
          configured={!!user?.has_graded_price_api_key} onClear={() => handleClearKey('graded_price_api_key')}
          value={gradedKey} onChange={setGradedKey} disabled={keysLoading} t={t}
        />
        <KeyField
          id="settings-pokeinvest-key" label={t('settings.pokeinvestKeyTitle')} hint={t('settings.pokeinvestKeyIntro')}
          link="https://www.pokeinvest.io/data-api" linkLabel={t('settings.pokeinvestKeyGetOne')}
          configured={!!user?.has_pokeinvest_api_key} onClear={() => handleClearKey('pokeinvest_api_key')}
          value={pokeinvestKey} onChange={setPokeinvestKey} disabled={keysLoading} t={t}
        />

        <button
          type="submit"
          className="btn btn-primary"
          disabled={keysLoading || !Object.keys(typedKeys).length}
          style={{ padding: '0.6rem 1.2rem', alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
        >
          {keysLoading ? (
            <div className="spinner" style={{ width: '14px', height: '14px', margin: 0, borderWidth: '2px' }}></div>
          ) : t('common.save')}
        </button>
      </form>


          {!deviceMode && <AccessKey user={user} onUpdateUser={onUpdateUser} showToast={showToast} origin={origin} />}
        </div>
  );
}
