const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const db = require('../db');
const { hashSessionToken } = require('../utils/authHelpers');
const { enter } = require('../members/session');

// The marker on a 401 that means "this request carries no usable session". The
// SPA signs out on this and nothing else (frontend/src/utils/sessionExpiry.js), so
// a route answering 401 for some other reason can never log anyone out. Only this
// gate sends it.
const SESSION_EXPIRED = 'session_expired';

async function authenticateToken(req, res, next) {
  let token = null;
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  }

  if (!token) {
    return res.status(401).json({ error: "You're not logged in", code: SESSION_EXPIRED });
  }

  try {
    const columns = `u.username, u.role, u.share_token, u.share_enabled, u.share_locations,
                     u.tcg_api_key, u.psa_api_token, u.graded_price_api_key, u.pokeinvest_api_key,
                     u.graded_price_provider, u.api_key, u.oidc_sub,
                     u.nav_tabs, u.ui_prefs, u.value_by_condition, u.condition_factors, u.default_price_paid,
                     u.art_upload_limit`;
    // Sessions are stored hashed (authHelpers.hashSessionToken), so it is the
    // hash that is looked up -- the stored value itself is not a credential.
    const tokenHash = hashSessionToken(token);
    let session = await db.get(`
      SELECT s.user_id, ${columns}
      FROM sessions s
      JOIN users u ON s.user_id = u.id
      WHERE s.token = ? AND s.expires_at > DATETIME('now')
    `, [tokenHash]);

    // Not a session? It may be an API key — a long-lived credential for scripts
    // and dashboards (issue #33). What makes that safe to hand out is the GET-only
    // rule below: a leaked key exposes the collection, it cannot edit or delete it.
    // Keys are stored as the same SHA-256 a session is (authHelpers.hashApiKey),
    // so the hash already computed above is what names the row.
    let viaApiKey = false;
    if (!session) {
      session = await db.get(`SELECT u.id AS user_id, ${columns} FROM users u WHERE u.api_key = ?`, [tokenHash]);
      if (session) {
        if (req.method !== 'GET') {
          return res.status(403).json({ error: 'API keys can only read. Log in to make changes.' });
        }
        viaApiKey = true;
      }
    }

    if (!session) {
      return res.status(401).json({ error: 'Your session has expired. Log in again.', code: SESSION_EXPIRED });
    }

    req.user = {
      id: session.user_id,
      username: session.username,
      role: session.role,
      art_upload_limit: session.art_upload_limit ?? null,
      share_token: session.share_token,
      share_enabled: session.share_enabled,
      share_locations: session.share_locations,
      tcg_api_key: session.tcg_api_key || '',
      psa_api_token: session.psa_api_token || '',
      graded_price_api_key: session.graded_price_api_key || '',
      pokeinvest_api_key: session.pokeinvest_api_key || '',
      // Which service, and so which of the two price keys above, a copy's value
      // is fetched with (NULL: the default). The fetch route reads it, and GET /me
      // reports it from here.
      graded_price_provider: session.graded_price_provider ?? null,
      api_key: session.api_key || '',
      oidc_sub: session.oidc_sub || null,
      nav_tabs: session.nav_tabs ?? null,
      ui_prefs: session.ui_prefs ?? null,
      // How the owner values copies (shared/copyAttributes.mjs valuationOf), read by
      // every total and by an add's default price paid. Selected above for that,
      // and GET /me reports them from here, so leaving them off read every account
      // as the defaults whatever it had saved.
      value_by_condition: session.value_by_condition,
      condition_factors: session.condition_factors ?? null,
      default_price_paid: session.default_price_paid,
      via_api_key: viaApiKey
    };
    // Which session this is, for the routes that end it (logout) or keep it while
    // ending the others (a password change). Beside req.user, not in it, because
    // req.user is what GET /me serializes. Null for an API key, which has none.
    req.sessionTokenHash = viaApiKey ? null : tokenHash;
    // Who logged in. In somebody else's collection req.user becomes its owner, and what
    // is not for them is refused here (members/session.js).
    req.actor = req.user;
    const refused = viaApiKey ? null : await enter(req);
    if (refused) return res.status(refused.status).json(refused.body);
    next();
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Couldn't check your login" });
  }
}

// Restrict to admin role only. Must run after authenticateToken.
function requireAdmin(req, res, next) {
  // Read-only or not, an API key is not an admin credential: it lives in a config
  // file on some other machine, and the admin surface reads other people's
  // accounts. Admin work needs an actual login.
  if (req.user && req.user.via_api_key) {
    return res.status(403).json({ error: "API keys can't be used for admin pages. Log in instead." });
  }
  if (req.user && req.user.role === 'admin') {
    next();
  } else {
    res.status(403).json({ error: 'Only admins can do this' });
  }
}

// TRUST_PROXY, as Express's `trust proxy` setting: a hop count ("1"), or an
// Express trust string ("loopback", a subnet list).
//
// "true" is the exception. Express reads `true` as "trust every hop", which makes
// req.ip the LEFT-most X-Forwarded-For entry -- a value the client writes itself,
// so rotating it defeated every IP rate limit, login included. Someone writing
// "true" means "there is a proxy in front", so it is taken as one hop, which is
// what the docs always described, and the boot log says so (`warning`).
function trustProxySetting(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return { value: undefined };
  const tp = String(raw).trim();
  if (tp.toLowerCase() === 'true') {
    return {
      value: 1,
      warning: 'TRUST_PROXY=true is read as TRUST_PROXY=1 (one reverse proxy). Trusting every hop would let any client '
        + 'choose its own IP through X-Forwarded-For and walk past the rate limits. Set the hop count to silence this.',
    };
  }
  return { value: Number.isNaN(Number(tp)) ? tp : Number(tp) };
}

// Signed-in limiters count per account rather than per address: a household
// behind one router is several people, and one of them importing should not
// spend everyone else's budget. A request without an account (none of the routes
// these are mounted on take one) falls back to its address.
function perUserKey(req) {
  const person = req.actor || req.user;
  if (person && person.id != null) return `user:${person.id}`;
  return ipKeyGenerator(req.ip || '');
}

// Throttle auth endpoints to slow down credential-stuffing/brute-force attempts.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many tries. Wait 15 minutes and try again.' }
});

// Password sign-in: the same ceiling, spent only by FAILED attempts. Guessing
// still gets 20 tries a window, and a household sharing one address no longer
// locks itself out by signing in.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many tries. Wait 15 minutes and try again.' }
});

// Changing a password checks the current one, which is a password guess like any
// sign-in, made with a session someone may have stolen. Per account, and only a
// wrong current password counts (the route marks it in res.locals): a typo in the
// new one, or a save that changes no password, costs nothing.
const passwordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: perUserKey,
  skip: (req) => !req.body || req.body.password === undefined,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => !(res.locals && res.locals.wrongPassword),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many tries. Wait 15 minutes and try again.' }
});

// The card search proxies to the external Pokémon TCG API. The ceiling is
// generous — it exists to stop a logged-in client from hammering the upstream
// API, not to throttle normal use.
const searchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  keyGenerator: perUserKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many searches. Wait a few minutes and try again.' }
});

// The camera scanner asks once for each card laid down, one a second at the very best.
// The match itself is worked out here: only a card this install has never seen is asked
// for elsewhere, and only once.
const scanLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 900,
  keyGenerator: perUserKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many scans. Wait a few minutes and try again.', code: 'rate_limited' }
});

// An import's preview (POST /import with `preview`), which writes nothing.
const isImportPreview = (req) => !!(req.body && req.body.preview === true);

// Import is heavy (up to 5000 rows, many serial writes each) and rare in normal
// use, so it gets a tight ceiling. A backup restore shares it, and is counted
// before its body is read (server.js). A preview is counted by the limiter below.
const importLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  keyGenerator: perUserKey,
  skip: isImportPreview,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many imports. Wait an hour and try again.' }
});

// A preview looks every row up as the import itself would, and a person may read
// one file a few times over while choosing its columns, so previews have a budget
// of their own beside the one above, which counts the import they lead to.
const importPreviewLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 60,
  keyGenerator: perUserKey,
  skip: (req) => !isImportPreview(req),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many imports. Wait an hour and try again.' }
});

// Picture uploads (binder artwork and card pictures) an hour: each one is decoded
// and re-encoded by sharp. -1 is unlimited and 0 blocks them. A user's own limit
// (set in Admin) wins over ART_UPLOAD_LIMIT.
const isUploadLimit = (value) => Number.isSafeInteger(value) && value >= -1;
function artUploadDefault() {
  const raw = (process.env.ART_UPLOAD_LIMIT || '').trim();
  return raw && isUploadLimit(Number(raw)) ? Number(raw) : 60;
}
// The person who logged in, also in somebody else's collection (as perUserKey).
const artUploadLimitFor = (req) => (req.actor || req.user)?.art_upload_limit ?? artUploadDefault();

const artUploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: artUploadLimitFor,
  skip: (req) => artUploadLimitFor(req) === -1,
  keyGenerator: perUserKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: (req) => ({
    error: artUploadLimitFor(req) === 0
      ? "You can't upload pictures. Ask an admin."
      : 'Too many uploads. Wait an hour and try again.'
  })
});

// Public share links (routes/shared.js). No account, so per address. Each view
// builds a whole collection and its stats; this is far above what reading one
// takes and well below what scraping one in a loop would.
const shareLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  // Binder artwork images are a row lookup and a file each, and a shared binder
  // can show dozens of them on one page.
  skip: (req) => /\/art\/[^/]+$/.test(req.path),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Wait a minute and try again.' }
});

// Friends' servers calling in (routes/friendExchange.js). No account either, so per
// address: a friend calls every few minutes and asks a handful of times at most when
// there is a lot to catch up on. Everybody behind one address, or behind a proxy this
// server was not told about (TRUST_PROXY), shares it: a thousand friends (friends/links.js)
// are some 200 a minute, and more after a restart.
const friendExchangeLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 900,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Wait a minute and try again.' }
});

// Letting somebody into a collection says whether there is a user of that name. One with
// an @ is on no list, so this is slow enough that nobody finds those by trying.
const memberLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  keyGenerator: perUserKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many tries. Wait 15 minutes and try again.', code: 'rate_limited' }
});

// The things in Friends that make this server call an address a member gave it: using
// a friend code, trying a friend again, checking this server's own. Unthrottled, that
// is a way to have the server knock on doors for you.
const friendCallLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  keyGenerator: perUserKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many tries. Wait a few minutes and try again.', code: 'rate_limited' }
});

module.exports = {
  authenticateToken, requireAdmin, authLimiter, loginLimiter, passwordLimiter, searchLimiter, scanLimiter, importLimiter,
  importPreviewLimiter, artUploadLimiter, isUploadLimit, artUploadDefault, shareLimiter, friendExchangeLimiter, friendCallLimiter, memberLimiter, trustProxySetting
};
