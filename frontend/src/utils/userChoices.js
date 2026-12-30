// Picking users of this server by typing (components/settings/UserPicker.jsx).
const plain = (text) => String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();

// Who is left to pick for what was typed: that very name first, then those that start with it.
export function matchUsers(typed, users, picked) {
  const line = plain(typed);
  const left = users.filter(u => !picked.some(one => one.id === u.id));
  const at = (u) => plain(u.username).indexOf(line);
  const rank = (u) => (u.username.toLowerCase() === typed.trim().toLowerCase() ? 0 : plain(u.username) === line ? 1 : at(u) === 0 ? 2 : 3);
  return left.filter(u => at(u) >= 0).sort((a, b) => rank(a) - rank(b));
}

// What to send: those picked, and what is still in the field. A name that is not in the list
// is for the server to find: the list leaves out names with an @ (they can be somebody's
// email address) and accounts made since it was loaded.
export function usersToAdd(typed, users = [], picked = []) {
  const name = typed.trim();
  if (!name) return { names: picked.map(u => u.username), body: { ids: picked.map(u => u.id) } };
  const same = (u) => u.username.toLowerCase() === name.toLowerCase();
  if (picked.some(same)) return usersToAdd('', users, picked);
  const known = users.find(u => u.username === name) || users.find(same);
  if (known) return usersToAdd('', users, [...picked, known]);
  return { names: [...picked.map(u => u.username), name], body: { ids: picked.map(u => u.id), username: name } };
}
