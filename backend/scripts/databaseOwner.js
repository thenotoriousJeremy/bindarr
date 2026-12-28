// docker exec runs as root unless told otherwise, while the server runs as the
// unprivileged `node` user (entrypoint.sh drops to it with gosu). A root process
// writing the database can leave root-owned -wal/-shm files beside it, which the
// server then cannot open, and a models directory it makes is one the server cannot
// write into. So a script run as root becomes whoever owns the directory it works in
// -- `node`, in the image -- before it opens or writes anything.
const fs = require('fs');
const path = require('path');

// The directory of the database the server uses (db/connection.js), found without
// loading it, which would open it.
const databaseDir = () => path.dirname(path.resolve(process.env.DB_PATH || path.join(__dirname, '..', 'database', 'bindarr.db')));

function becomeDatabaseOwner(dir = databaseDir()) {
  if (typeof process.getuid !== 'function' || process.getuid() !== 0) return;
  // One not made yet belongs to whoever owns the directory it will be in.
  let there = path.resolve(dir);
  while (!fs.existsSync(there) && path.dirname(there) !== there) there = path.dirname(there);
  const owner = fs.statSync(there);
  if (owner.uid === 0) return;
  process.setgroups([owner.gid]);
  process.setgid(owner.gid);
  process.setuid(owner.uid);
}

module.exports = { becomeDatabaseOwner, databaseDir };
