// The ending every route shares. An error nobody expected is logged in full and
// answered with a 500 that says what failed, never why:
//
//   router.get('/notes', route('Failed to load notes', async (req, res) => { ... }));
//   router.post('/import', route({ error: 'Import failed', code: 'import_failed' }, async (req, res) => { ... }));
//
// It used to be written out at the end of each of about 170 routes. Statements
// ahead of the first await are covered too, so a route needs no try of its own
// unless it does something else with the error.
//
// A Refusal is an error that is the answer: thrown where the code can no longer
// answer for itself, inside a transaction it has to roll back or in a function the
// route calls. The client gets its status and its message, which is written for the
// user, and nothing is logged.
//
//   throw new Refusal(409, 'You already have a tag with that name', 'tag_name_taken');

class Refusal extends Error {
  // `code` and `params` are what the interface translates (frontend utils/apiError.js).
  constructor(status, message, code, params) {
    super(message);
    this.status = status;
    this.code = code;
    this.params = params;
  }

  // The answer. A kind of refusal that says more overrides this.
  get body() {
    return { error: this.message, code: this.code, params: this.params };
  }
}

// What of an error goes in the log. A failed request to a card provider carries
// that request, API key included, so only what went wrong is logged for it. A
// refusal has nothing to add, except when it stands for something that failed
// behind it (a price service that is down, answered as a 502).
function loggable(err) {
  if (err instanceof Refusal) return err.status >= 500 ? err.message : null;
  return err && err.isAxiosError ? (err.message || String(err)) : err;
}

function route(failure, handler) {
  if (typeof handler !== 'function') throw new TypeError('route() needs a handler');
  const body = typeof failure === 'string' ? { error: failure } : failure;
  const label = `${body.error.replace(/\.$/, '')}:`;

  return async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (err) {
      const detail = loggable(err);
      if (detail !== null) console.error(label, detail);
      // Part of the answer has gone out, so no other can: Express ends the
      // connection, and the client sees a broken download, not half a file.
      if (res.headersSent) next(err);
      else if (err instanceof Refusal) res.status(err.status).json(err.body);
      else res.status(500).json(body);
    }
  };
}

module.exports = { route, Refusal };
