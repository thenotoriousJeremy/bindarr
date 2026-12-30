// What somebody can reach in another user's collection (src/members/access.js), held to
// the routes the server really has: each is allowed or refused by name, so one that is
// added later fails here until somebody decides about it.
const assert = require('assert');
const os = require('os');
const path = require('path');

process.env.DB_PATH = path.join(os.tmpdir(), `bindarr-memberaccess-${process.pid}.db`);
const db = require('../src/db');
const { API_MOUNTS } = require('../src/routes/mounts');
const { authenticateToken } = require('../src/middleware/auth');
const { ALLOWED, REFUSED, REFUSED_AREAS, WAYS_OUT, mayReach, isWayOut } = require('../src/members/access');

// Every route behind a login: 'GET /api/collection/:id'.
function gatedRoutes() {
  const out = [];
  const walk = (prefix, router, behindGate) => {
    let gated = behindGate;
    for (const layer of router.stack) {
      if (layer.route) {
        const { path: at, methods, stack } = layer.route;
        if (!gated && !stack.some(one => one.handle === authenticateToken)) continue;
        for (const method of methods._all ? ['all'] : Object.keys(methods)) out.push(`${method.toUpperCase()} ${prefix}${at === '/' ? '' : at}`);
      } else if (layer.handle === authenticateToken) gated = true;
      else if (layer.handle.stack) walk(`${prefix}/sub`, layer.handle, gated);
    }
  };
  for (const entry of API_MOUNTS) {
    walk(entry.path, typeof entry.router === 'function' ? entry.router() : require(`../src/routes/${entry.router}`), !entry.public);
  }
  return out;
}

const inArea = (entry) => REFUSED_AREAS.some(area => { const at = entry.split(' ')[1]; return at === area || at.startsWith(`${area}/`); });
const sample = (at) => at.replace(/:\w+/g, '7');

(async () => {
  const routes = gatedRoutes();
  assert.ok(routes.length > 200, `only ${routes.length} routes found`);
  const undecided = routes.filter(one => !ALLOWED.includes(one) && !REFUSED.includes(one) && !inArea(one));
  assert.deepStrictEqual(undecided, [], 'decide about these in src/members/access.js');
  const gone = [...ALLOWED, ...REFUSED, ...WAYS_OUT].filter(one => !routes.includes(one));
  assert.deepStrictEqual(gone, [], 'the server has no such route any more');
  assert.deepStrictEqual(ALLOWED.filter(one => REFUSED.includes(one) || inArea(one)), [], 'both allowed and refused');

  for (const one of routes) {
    const [method, at] = one.split(' ');
    assert.strictEqual(await mayReach(method === 'ALL' ? 'POST' : method, sample(at)), ALLOWED.includes(one), one);
  }

  // As Express reads an address, and closed for whatever it does not know.
  const cases = [
    ['GET', '/API/Auth/Me/', true], ['HEAD', '/api/collection', true], ['GET', '/api/collection?limit=5', true],
    ['DELETE', '/api/collection/trash', false], ['DELETE', '/API/Collection/TRASH/', false], ['DELETE', '/api/collection/12', true],
    ['PUT', '/api/Auth/Settings/', false], ['GET', '/api/admin', false], ['DELETE', '/api/account', false], ['DELETE', '/API/Account/', false], ['GET', '/API/ADMIN/users', false],
    ['GET', '/api/notes/', false], ['GET', '/api/friends/feed?x=/api/collection', false], ['GET', '/api/backup', false],
    ['GET', '/api/later', false], ['POST', '/api/auth/me', false], ['GET', '/api/collection/%zz', false], ['GET', '/api//collection', false],
    ['GET', '//api/collection', false], ['PROPFIND', '/api/collection', false],
  ];
  for (const [method, url, allowed] of cases) assert.strictEqual(await mayReach(method, url), allowed, `${method} ${url}`);

  assert.strictEqual(await isWayOut('POST', '/api/members/switch'), true);
  assert.strictEqual(await isWayOut('GET', '/api/collection'), false);
  console.log(`memberaccess.test.js: ${routes.length} routes decided`);
  await new Promise(done => db.dbConnection.close(done));
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
