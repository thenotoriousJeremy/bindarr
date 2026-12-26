// What a phone that keeps everything itself is told about its backups (MOBILE.md).

// Android Auto Backup gives an app 25 MB, and over that it backs nothing new up, without
// a word to anybody.
export const CLOUD_BACKUP_LIMIT = 25 * 1024 * 1024;
const SAVED_KEY = 'bindarr_backup_saved';

export const noteBackupSaved = (now = new Date()) => localStorage.setItem(SAVED_KEY, now.toISOString());
export const backupSavedAt = () => localStorage.getItem(SAVED_KEY);

// The size to name in the warning, in MB, or null while the cloud backup still takes it.
export const overCloudLimit = (bytes) => (bytes > CLOUD_BACKUP_LIMIT ? Math.ceil(bytes / (1024 * 1024)) : null);
