// Where friends' Bindarrs call this one (friends/exchange.js).
//
// Public, because the caller has no account here. What lets it in is the message
// itself: it has to be sealed for an account on this server, by a key that account has
// accepted or with a friend code it handed out. Everything else gets one and the same
// answer, so nobody can find out who has an account, or whom they know, by asking.
const express = require('express');
const { answerCall } = require('../friends');
const { mode } = require('../friends/address');
const { VERSION } = require('../friends/envelope');
const { friendExchangeLimiter } = require('../middleware/auth');

const router = express.Router();
const nothingHere = (res) => res.status(404).json({ error: 'Not found' });

// For somebody checking that their server can be reached: says only what answers.
router.get('/', (req, res) => (mode() === 'on' ? res.json({ bindarr: 'friends', v: VERSION }) : nothingHere(res)));

router.post('/', friendExchangeLimiter, async (req, res) => {
  try {
    const envelope = await answerCall(req.body);
    return envelope ? res.json(envelope) : nothingHere(res);
  } catch (error) {
    console.error('friends: answering a call failed:', error);
    return res.status(500).json({ error: 'Something went wrong.' });
  }
});

module.exports = router;
