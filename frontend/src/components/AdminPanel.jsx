import { useState, useEffect, useRef, memo } from 'react';
import { Shield, UserPlus, Key, Trash2, ToggleLeft, ToggleRight, Search, Users, HardDriveDownload, Download, FlaskConical, Sparkles, ImageUp } from 'lucide-react';
import AdminMetricsPanel from './AdminMetricsPanel';
import Modal from './Modal';
import CatalogPanel from './CatalogPanel';
import FriendReports from './friends/FriendReports';
import InstanceSettings from './InstanceSettings';
import PokemonMigrationBanner from './PokemonMigrationBanner';
import { currencySymbol } from '../utils/formatPrice';
import { saveFile } from '../utils/saveFile';
import { ask } from '../utils/ask';
import { useT } from '../utils/i18n';
import { sendJson } from '../utils/request';

const formatBytes = (n) => {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / Math.pow(1024, i)).toFixed(i ? 1 : 0)} ${u[i]}`;
};

// onRunSetup opens App's setup wizard. Admin used to draw a wizard of its own, and
// App's opened over it as soon as a key was saved in it.
function AdminPanel({ showToast, onRunSetup }) {
  const { t, locale } = useT();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterText, setFilterText] = useState('');

  // Add User Form States
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState('member');
  const [addLoading, setAddLoading] = useState(false);

  // Change Password Modal States
  const [targetUser, setTargetUser] = useState(null);
  const [updatePassword, setUpdatePassword] = useState('');
  const [pwdLoading, setPwdLoading] = useState(false);
  const mountedRef = useRef(true);

  // Upload limit dialog: the user being edited, and the text in its field.
  const [limitUser, setLimitUser] = useState(null);
  const [uploadLimit, setUploadLimit] = useState('');
  const [limitLoading, setLimitLoading] = useState(false);

  // Database backup states
  const [backups, setBackups] = useState([]);
  const [backupLoading, setBackupLoading] = useState(false);
  const [metricsData, setMetricsData] = useState(null);
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [metricsError, setMetricsError] = useState('');

  // Scan catalog management (and its own polling) lives in CatalogPanel now.
  useEffect(() => {
    mountedRef.current = true;
    fetchUsers();
    fetchBackups();
    fetchMetrics();
    return () => { mountedRef.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
















  const handleSeedDatabase = async () => {
    try {
      const res = await fetch('/api/admin/seed-cards', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        showToast(data.message);
        fetchUsers(); // Refresh stats
        fetchMetrics();
      } else {
        const data = await res.json().catch(() => ({}));
        showToast(data.error || t('admin.errSeed'), { error: true });
      }
    } catch (err) {
      console.error(err);
      showToast(t('admin.errSeed'), { error: true });
    }
  };

  const fetchMetrics = async () => {
    setMetricsLoading(true);
    setMetricsError('');
    try {
      const response = await fetch('/api/admin/metrics');
      if (!response.ok) throw new Error(t('admin.metricsError'));
      const data = await response.json();
      if (mountedRef.current) setMetricsData(data);
    } catch (err) {
      console.error(err);
      if (mountedRef.current) setMetricsError(t('admin.metricsError'));
    } finally {
      if (mountedRef.current) setMetricsLoading(false);
    }
  };

  const fetchBackups = async () => {
    try {
      const res = await fetch('/api/admin/backups');
      if (res.ok) {
        const data = await res.json();
        if (!mountedRef.current) return;
        setBackups(data.backups || []);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleDownloadBackup = async (file) => {
    try {
      const res = await fetch(`/api/admin/backups/${encodeURIComponent(file)}/download`);
      if (!res.ok) { showToast(t('admin.errDownload'), { error: true }); return; }
      await saveFile(await res.blob(), file);
    } catch (err) {
      console.error(err);
      showToast(t('admin.errDownload'), { error: true });
    }
  };

  const handleBackup = async () => {
    setBackupLoading(true);
    try {
      const res = await fetch('/api/admin/backups', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        showToast(t('admin.backupCreated', { file: data.file, size: formatBytes(data.size) }));
        fetchBackups();
      } else {
        showToast(data.error || t('admin.errBackup'), { error: true });
      }
    } catch (err) {
      console.error(err);
      showToast(t('admin.errBackup'), { error: true });
    } finally {
      setBackupLoading(false);
    }
  };

  const fetchUsers = async () => {
    try {
      setLoading(true);
      const response = await fetch('/api/admin/users');
      if (response.ok) {
        const data = await response.json();
        if (!mountedRef.current) return;
        setUsers(data);
      } else {
        showToast(t('admin.errUserList'), { error: true });
      }
    } catch (err) {
      console.error(err);
      showToast(t('common.errBackend'), { error: true });
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  const handleAddUser = async (e) => {
    e.preventDefault();
    if (newUsername.length < 3) {
      showToast(t('admin.errUsernameShort', { count: 3 }), { error: true });
      return;
    }
    if (newPassword.length < 8) {
      showToast(t('login.errPasswordShort', { count: 8 }), { error: true });
      return;
    }

    setAddLoading(true);
    try {
      const response = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: newUsername, password: newPassword, role: newRole })
      });

      if (response.ok) {
        showToast(t('sets.addedOne', { name: newUsername }));
        setNewUsername('');
        setNewPassword('');
        setNewRole('member');
        fetchUsers();
        fetchMetrics();
      } else {
        const data = await response.json();
        showToast(data.error || t('admin.errCreateUser'), { error: true });
      }
    } catch (err) {
      console.error(err);
      showToast(t('admin.errCreateUser'), { error: true });
    } finally {
      setAddLoading(false);
    }
  };

  const handleToggleRole = async (user, back = false) => {
    const nextRole = user.role === 'admin' ? 'member' : 'admin';
    if (user.username === 'admin') {
      showToast(t('admin.errDemoteRoot'), { error: true });
      return;
    }

    try {
      const response = await fetch(`/api/admin/users/${user.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: nextRole })
      });

      if (response.ok) {
        showToast(t('admin.roleUpdated', { role: nextRole, name: user.username }), back ? undefined : { onAction: () => handleToggleRole({ ...user, role: nextRole }, true) });
        fetchUsers();
      } else {
        const data = await response.json();
        showToast(data.error || t('admin.errRoleChange'), { error: true });
      }
    } catch (err) {
      console.error(err);
      showToast(t('admin.errRoleChange'), { error: true });
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    if (!targetUser) return;
    if (updatePassword.length < 8) {
      showToast(t('login.errPasswordShort', { count: 8 }), { error: true });
      return;
    }

    setPwdLoading(true);
    try {
      const response = await fetch(`/api/admin/users/${targetUser.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: updatePassword })
      });

      if (response.ok) {
        const data = await response.json();
        showToast(t(data.api_key_removed ? 'admin.passwordUpdatedKey' : 'admin.passwordUpdated', { name: targetUser.username }));
        setUpdatePassword('');
        setTargetUser(null);
      } else {
        const data = await response.json();
        showToast(data.error || t('settings.errPasswordUpdate'), { error: true });
      }
    } catch (err) {
      console.error(err);
      showToast(t('settings.errPasswordUpdate'), { error: true });
    } finally {
      setPwdLoading(false);
    }
  };

  const openUploadLimit = (user) => {
    setLimitUser(user);
    setUploadLimit(String(user.art_upload_limit ?? ''));
  };

  const handleSaveUploadLimit = async (e) => {
    e.preventDefault();
    setLimitLoading(true);
    try {
      await sendJson(`/api/admin/users/${limitUser.id}`, 'PUT', {
        art_upload_limit: uploadLimit === '' ? null : Number(uploadLimit),
      });
      showToast(t('admin.uploadLimitSaved', { name: limitUser.username }));
      setLimitUser(null);
      fetchUsers();
    } catch (err) {
      console.error(err);
      showToast(err.body?.error || t('admin.errUploadLimit'), { error: true });
    } finally {
      setLimitLoading(false);
    }
  };

  const handleDeleteUser = async (user) => {
    if (user.username === 'admin') {
      showToast(t('admin.errDeleteRoot'), { error: true });
      return;
    }

    if (!await ask({ title: t('admin.askDelete', { name: user.username }), text: t('admin.askDeleteText'), yes: t('common.delete'), name: user.username })) return;

    try {
      const response = await fetch(`/api/admin/users/${user.id}`, {
        method: 'DELETE'
      });

      if (response.ok) {
        showToast(t('toast.deleted', { name: user.username }));
        fetchUsers();
        fetchMetrics();
      } else {
        const data = await response.json();
        showToast(data.error || t('admin.errDeleteUser'), { error: true });
      }
    } catch (err) {
      console.error(err);
      showToast(t('admin.errDeleteUser'), { error: true });
    }
  };

  const filteredUsers = users.filter(u =>
    (u.username || '').toLowerCase().includes(filterText.toLowerCase()) ||
    (u.role || '').toLowerCase().includes(filterText.toLowerCase())
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      {/* Header Info */}
      <div className="glass-panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2 style={{ fontSize: '1.25rem', color: 'var(--text-strong)' }}>{t('account.people')}</h2>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          {onRunSetup && (
          <button 
            type="button" 
            className="btn btn-secondary btn-sm" 
            onClick={onRunSetup}
            style={{ padding: '0.5rem 1rem', height: '34px', fontSize: '0.8rem', border: '1px solid var(--border-glass)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
          >
            <Sparkles size={14} style={{ color: 'var(--accent-yellow)' }} />
            {t('admin.runSetupWizard')}
          </button>
          )}

          <button 
            type="button" 
            className="btn btn-secondary btn-sm" 
            onClick={handleSeedDatabase}
            style={{ padding: '0.5rem 1rem', height: '34px', fontSize: '0.8rem', border: '1px solid var(--border-glass)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
          >
            <FlaskConical size={14} aria-hidden="true" />
            {t('admin.generateTestCards')}
          </button>
          
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: 'var(--surface-1)', padding: '0.5rem 1rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)', height: '34px' }}>
            <Users size={16} style={{ color: 'var(--accent-blue)' }} />
            <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>{t('admin.totalTrainers', { count: users.length })}</span>
          </div>
        </div>
      </div>

      {/* pokemontcg.io card-id migration; hides itself when there is nothing to do. */}
      <PokemonMigrationBanner showToast={showToast} />

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '1.5rem' }} className="admin-grid-layout">
        {/* Registration Panel */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <UserPlus size={18} style={{ color: 'var(--accent-blue)' }} />
            {t('admin.registerTitle')}
          </h3>
          <form onSubmit={handleAddUser} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="admin-new-username">{t('login.username')}</label>
              <input
                id="admin-new-username"
                type="text"
                name="new-username"
                autoComplete="off"
                className="input-control"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                required
                disabled={addLoading}
              />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="admin-new-password">{t('login.password')}</label>
              <input
                id="admin-new-password"
                type="password"
                name="new-user-password"
                autoComplete="new-password"
                className="input-control"
                placeholder={t('settings.newPasswordPlaceholder', { count: 8 })}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                disabled={addLoading}
              />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="admin-new-role">{t('admin.role')}</label>
              <select id="admin-new-role" className="select-control" value={newRole} onChange={(e) => setNewRole(e.target.value)} disabled={addLoading}>
                <option value="member">{t('admin.roleMember')}</option>
                <option value="admin">{t('admin.roleAdmin')}</option>
              </select>
            </div>
            <button type="submit" className="btn btn-primary" style={{ padding: '0.6rem', fontWeight: 700 }} disabled={addLoading}>
              {addLoading ? <div className="spinner" style={{ width: '14px', height: '14px', margin: 0, borderWidth: '2px' }}></div> : t('login.setupSubmit')}
            </button>
          </form>
        </div>

        {/* Instance Settings Panel */}
        <InstanceSettings showToast={showToast} />

        {/* Scan catalogs. One build per game+language: download the cards, then index
            their artwork. Replaced the per-set / whole-game ORB index panel. */}
        <CatalogPanel showToast={showToast} />

        {/* Database Backup Panel */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
            <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <HardDriveDownload size={18} style={{ color: 'var(--accent-blue)' }} />
              {t('admin.backupTitle')}
            </h3>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleBackup}
              disabled={backupLoading}
              style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', height: '34px' }}
            >
              {backupLoading ? <div className="spinner" style={{ width: '14px', height: '14px', margin: 0, borderWidth: '2px' }}></div> : <><HardDriveDownload size={14} /> {t('admin.backUpNow')}</>}
            </button>
          </div>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0, lineHeight: 1.4 }}>
            {t('admin.backupHint', { keep: 10, dbFile: 'bindarr.db' })}
          </p>

          {backups.length === 0 ? (
            <div style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
              {t('admin.noBackups')}
            </div>
          ) : (
            <div className="collection-table-wrapper" style={{ overflowX: 'auto' }}>
              <table className="collection-table">
                <thead>
                  <tr>
                    <th>{t('admin.colFile')}</th>
                    <th className="hide-mobile">{t('admin.colCreated')}</th>
                    <th>{t('catalog.thSize')}</th>
                    <th>{t('admin.colActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {backups.map(b => (
                    <tr key={b.file}>
                      <td style={{ fontWeight: 600, color: 'var(--text-strong)', fontFamily: 'monospace', fontSize: '0.78rem' }}>{b.file}</td>
                      <td className="hide-mobile" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{new Date(b.created_at).toLocaleString(locale)}</td>
                      <td style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{formatBytes(b.size)}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-icon-only"
                          title={t('admin.downloadBackup')}
                          aria-label={t('admin.downloadBackup')}
                          onClick={() => handleDownloadBackup(b.file)}
                        >
                          <Download size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* User Maintenance Table */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
            <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Shield size={18} style={{ color: 'var(--accent-yellow)' }} />
              {t('admin.metricsUsers')}
            </h3>
            <div style={{ position: 'relative', width: '100%', maxWidth: '220px' }}>
              <input
                type="text"
                className="input-control"
                placeholder={t('admin.filterTrainers')}
                aria-label={t('admin.filterTrainers')}
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                style={{ width: '100%', paddingLeft: '2rem', paddingVertical: '0.35rem', fontSize: '0.85rem' }}
              />
              <Search size={14} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            </div>
          </div>

          {loading ? (
            <div className="spinner"></div>
          ) : filteredUsers.length === 0 ? (
            <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
              {t('admin.noTrainerMatch')}
            </div>
          ) : (
            <div className="collection-table-wrapper" style={{ overflowX: 'auto' }}>
              <table className="collection-table">
                <thead>
                  <tr>
                    <th>{t('login.username')}</th>
                    <th>{t('admin.role')}</th>
                    <th className="hide-mobile">{t('admin.colCreated')}</th>
                    <th>{t('nav.cards')}</th>
                    <th>{t('dash.value')}</th>
                    <th>{t('admin.colActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map(user => (
                    <tr key={user.id}>
                      <td style={{ fontWeight: 700, color: 'var(--text-strong)' }}>{user.username}</td>
                      <td>
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          padding: '0.2rem 0.5rem',
                          borderRadius: '12px',
                          backgroundColor: user.role === 'admin' ? 'rgba(239, 68, 68, 0.15)' : 'rgba(59, 130, 246, 0.15)',
                          color: user.role === 'admin' ? 'var(--accent-red)' : 'var(--accent-blue)',
                          border: user.role === 'admin' ? '1px solid rgba(239,68,68,0.2)' : '1px solid rgba(59,130,246,0.2)'
                        }}>
                          {t(user.role === 'admin' ? 'admin.roleAdmin' : 'admin.roleMember')}
                        </span>
                      </td>
                      <td className="hide-mobile" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                        {new Date(user.created_at).toLocaleDateString(locale)}
                      </td>
                      <td style={{ fontWeight: 600 }}>{(user.total_cards || 0).toLocaleString(locale)}</td>
                      <td style={{ fontWeight: 700, color: 'var(--accent-yellow)' }}>
                        {currencySymbol(user.value_currency)}{(user.total_value || 0).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.35rem' }}>
                          <button 
                            className="btn btn-secondary btn-icon-only"
                            title={t('admin.toggleRole')}
                            aria-label={t('admin.toggleRole')}
                            onClick={() => handleToggleRole(user)}
                            disabled={user.username === 'admin'}
                          >
                            {user.role === 'admin' ? <ToggleRight size={14} style={{ color: 'var(--accent-blue)' }} /> : <ToggleLeft size={14} />}
                          </button>
                          <button 
                            className="btn btn-secondary btn-icon-only"
                            title={t('admin.resetPassword')}
                            aria-label={t('admin.resetPassword')}
                            onClick={() => setTargetUser(user)}
                          >
                            <Key size={14} style={{ color: 'var(--accent-yellow)' }} />
                          </button>
                          <button
                            className="btn btn-secondary btn-icon-only"
                            title={t('admin.uploadLimit')}
                            aria-label={t('admin.uploadLimit')}
                            onClick={() => openUploadLimit(user)}
                          >
                            <ImageUp size={14} />
                          </button>
                          <button 
                            className="btn btn-danger btn-icon-only"
                            title={t('admin.deleteAccount')}
                            aria-label={t('admin.deleteAccount')}
                            onClick={() => handleDeleteUser(user)}
                            disabled={user.username === 'admin'}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <AdminMetricsPanel
        metricsData={metricsData}
        metricsError={metricsError}
        metricsLoading={metricsLoading}
        onRefresh={fetchMetrics}
      />

      <FriendReports showToast={showToast} />

      {limitUser && (
        <Modal onClose={() => setLimitUser(null)} label={t('admin.uploadLimit')} dirty={uploadLimit !== String(limitUser.art_upload_limit ?? '')} closeOnBackdrop={false} className="glass-panel" style={{ maxWidth: '380px', width: '100%', maxHeight: '90vh', overflowY: 'auto', overscrollBehavior: 'contain', padding: '2rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('admin.uploadLimit')}</h3>
          <form onSubmit={handleSaveUploadLimit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="admin-upload-limit">{t('admin.uploadLimitFor', { name: limitUser.username })}</label>
              <input
                id="admin-upload-limit"
                type="number"
                min="-1"
                step="1"
                className="input-control"
                placeholder={String(limitUser.art_upload_default)}
                value={uploadLimit}
                onChange={(e) => setUploadLimit(e.target.value)}
                autoFocus
                disabled={limitLoading}
              />
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: '0.4rem 0 0' }}>
                {t('admin.uploadLimitHint', { limit: limitUser.art_upload_default })}
                {limitUser.role === 'admin' && ` ${t('admin.uploadLimitAdmin')}`}
              </p>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setLimitUser(null)} disabled={limitLoading}>
                {t('common.cancel')}
              </button>
              <button type="submit" className="btn btn-primary" disabled={limitLoading}>{t('common.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {/* Change Password Dialog Overlay */}
      {targetUser && (
        <Modal onClose={() => { setTargetUser(null); setUpdatePassword(''); }} label={t('admin.resetPassword')} dirty={!!updatePassword} closeOnBackdrop={false} className="glass-panel" style={{ maxWidth: '380px', width: '100%', maxHeight: '90vh', overflowY: 'auto', overscrollBehavior: 'contain', padding: '2rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <div>
              <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('admin.resetPassword')}</h3>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem' }}>{t('admin.resetPasswordFor')} <strong>{targetUser.username}</strong></p>
            </div>
            <form onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="admin-reset-password">{t('settings.newPassword')}</label>
                <input
                  id="admin-reset-password"
                  type="password"
                  name="reset-password"
                  autoComplete="new-password"
                  className="input-control"
                  placeholder={t('settings.newPasswordPlaceholder', { count: 8 })}
                  value={updatePassword}
                  onChange={(e) => setUpdatePassword(e.target.value)}
                  required
                  autoFocus
                  disabled={pwdLoading}
                />
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
                <button type="button" className="btn btn-secondary" onClick={() => { setTargetUser(null); setUpdatePassword(''); }} disabled={pwdLoading}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn btn-primary" disabled={pwdLoading}>
                  {pwdLoading ? <div className="spinner" style={{ width: '14px', height: '14px', margin: 0, borderWidth: '2px' }}></div> : t('common.save')}
                </button>
              </div>
            </form>
        </Modal>
      )}

    </div>
  );
}

// Memoized: App re-renders on every toast, and its props here are stable.
export default memo(AdminPanel);
