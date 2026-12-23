import test from 'node:test';
import assert from 'node:assert/strict';
import { isDataWrite, noteWrite, takeUnseenWrites } from './unseenWrites.js';

test('an accepted write to the API counts; reads, failures and other hosts do not', () => {
  assert.equal(isDataWrite('PUT', '/api/sealed/units/4/open'), true);
  assert.equal(isDataWrite('post', '/api/collection/bulk?x=1'), true);
  assert.equal(isDataWrite('DELETE', '/api/sealed/purchases/2'), true);
  assert.equal(isDataWrite('GET', '/api/collection'), false);
  assert.equal(isDataWrite(undefined, '/api/collection'), false);
  assert.equal(isDataWrite('PUT', '/api/sealed/units/4/open', false), false);
  assert.equal(isDataWrite('POST', 'https://example.com/api/collection'), false);
  assert.equal(isDataWrite('POST', '/models/x'), false);
});

test('writes that change nothing a tab shows are left out', () => {
  assert.equal(isDataWrite('POST', '/api/auth/login'), false);
  assert.equal(isDataWrite('POST', '/api/scan-match'), false);
  assert.equal(isDataWrite('POST', '/api/locations/3/recommend'), false);
  assert.equal(isDataWrite('POST', '/api/locations/3/recommend-batch'), false);
  assert.equal(isDataWrite('POST', '/api/locations/put-away'), false, 'a plan');
  assert.equal(isDataWrite('POST', '/api/export'), false);
  assert.equal(isDataWrite('POST', '/api/import'), false, 'mostly a look at a list; the page announces an import');
  assert.equal(isDataWrite('POST', '/api/collection/lookup'), false, 'reads the copies of a stack');
  assert.equal(isDataWrite('POST', '/api/notifications/channels/1/test'), false);
  assert.equal(isDataWrite('PUT', '/api/friends/posts/3/reaction'), false);
  assert.equal(isDataWrite('POST', '/api/friends/seen'), false);
  // Their neighbours do change things.
  assert.equal(isDataWrite('POST', '/api/locations/3/resort'), true);
  assert.equal(isDataWrite('POST', '/api/locations/3/apply-all'), true);
  assert.equal(isDataWrite('POST', '/api/locations/put-away/all'), true);
  assert.equal(isDataWrite('POST', '/api/notifications/channels'), true);
  assert.equal(isDataWrite('POST', '/api/import-container'), true);
});

test('unseen writes are taken once', () => {
  assert.equal(takeUnseenWrites(), false);
  noteWrite();
  noteWrite();
  assert.equal(takeUnseenWrites(), true);
  assert.equal(takeUnseenWrites(), false);
});
