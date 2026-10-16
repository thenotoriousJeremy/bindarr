const express = require('express');
const { getRates } = require('../utils/fxRates');

const router = express.Router();

// Unauthenticated on purpose: a public shared collection renders prices too, and
// these are public reference rates with nothing user-specific in them.
router.get('/', async (req, res) => {
  try {
    res.set('Cache-Control', 'public, max-age=3600');
    res.json(await getRates());
  } catch (error) {
    console.error('Failed to read fx rates:', error.message);
    res.status(500).json({ error: 'Failed to read exchange rates' });
  }
});

module.exports = router;
