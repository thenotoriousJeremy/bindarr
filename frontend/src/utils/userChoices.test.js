import test from 'node:test';
import assert from 'node:assert/strict';
import { matchUsers, usersToAdd } from './userChoices.js';

const users = ['anna', 'Hanna', 'José', 'robin'].map((username, i) => ({ id: i + 1, username }));
const [anna, hanna, , robin] = users;
const names = (list) => list.map(u => u.username);

test('typing narrows the list, names that start with it first', () => {
  assert.deepEqual(names(matchUsers('', users, [])), ['anna', 'Hanna', 'José', 'robin']);
  assert.deepEqual(names(matchUsers('AN', [hanna, anna], [])), ['anna', 'Hanna']);
  assert.deepEqual(names(matchUsers('jose', users, [])), ['José']);
  assert.deepEqual(matchUsers('zz', users, []), []);
  assert.deepEqual(names(matchUsers('an', users, [anna])), ['Hanna'], 'one who is picked is not offered again');
});

test('those picked and a whole name still in the field are added together', () => {
  assert.deepEqual(usersToAdd('', users, [anna, robin]), { names: ['anna', 'robin'], body: { ids: [1, 4] } });
  assert.deepEqual(usersToAdd(' Robin ', users, [anna]), { names: ['anna', 'robin'], body: { ids: [1, 4] } });
  assert.deepEqual(usersToAdd('ANNA', users, [anna]).body, { ids: [1] });
});

test('the very name that was typed comes first', () => {
  const alike = ['jose', 'jose luis', 'josé'].map((username, id) => ({ id, username }));
  assert.deepEqual(names(matchUsers('josé', alike, [])), ['josé', 'jose', 'jose luis']);
  assert.deepEqual(names(matchUsers('jose', alike, [])), ['jose', 'josé', 'jose luis']);
});

test('part of a name is sent as it is, not as the user it could be', () => {
  assert.deepEqual(usersToAdd('rob', users, [anna]).body, { ids: [1], username: 'rob' });
});

test('a name the list leaves out, or no list, is for the server to find', () => {
  assert.deepEqual(usersToAdd('pat@example.com', users, [anna]), { names: ['anna', 'pat@example.com'], body: { ids: [1], username: 'pat@example.com' } });
  assert.deepEqual(usersToAdd('robin', undefined, []), { names: ['robin'], body: { ids: [], username: 'robin' } });
});
