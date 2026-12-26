import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals } from './renderHarness.js';
import { backupSavedAt, noteBackupSaved, overCloudLimit, CLOUD_BACKUP_LIMIT } from './backupNote.js';

installBrowserGlobals();

test('the last saved backup file is remembered', () => {
  assert.equal(backupSavedAt(), null);
  noteBackupSaved(new Date('2026-12-26T10:00:00Z'));
  assert.equal(backupSavedAt(), '2026-12-26T10:00:00.000Z');
});

test('only data past what Android backs up is warned about', () => {
  assert.equal(overCloudLimit(0), null);
  assert.equal(overCloudLimit(CLOUD_BACKUP_LIMIT), null);
  assert.equal(overCloudLimit(CLOUD_BACKUP_LIMIT + 1), 26);
});
