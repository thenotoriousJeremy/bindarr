// Saved collection views: a name and the collection screen's state (search,
// filters, sort, stacking, view mode, columns) as the JSON that screen wrote. On
// the server rather than in the browser, so a view saved on the desktop is there
// on the phone. The server does not read the config; it only bounds its size.
//
//   GET    /api/views        the user's views, in their order
//   POST   /api/views        { name, config }
//   PUT    /api/views/:id    { name?, config?, position? }
//   DELETE /api/views/:id
'use strict';

const express = require('express');
const db = require('../db');

const router = express.Router();

const NAME_MAX = 60;
const CONFIG_MAX = 20000;
const VIEW_LIMIT = 100;

function readName(value) {
  if (typeof value !== 'string' || !value.trim()) return { error: 'name is required' };
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length > NAME_MAX) return { error: `A view name can be at most ${NAME_MAX} characters` };
  return { value: name };
}

function readConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'config must be an object' };
  const text = JSON.stringify(value);
  if (text.length > CONFIG_MAX) return { error: 'This view holds too much to save' };
  return { value: text };
}

const isDuplicate = (error) => /UNIQUE constraint failed: saved_views\.user_id, saved_views\.name/.test(String(error && error.message));
const shape = (row) => ({ id: row.id, name: row.name, position: row.position, config: JSON.parse(row.config) });

router.get('/', async (req, res) => {
  try {
    const rows = await db.all(`SELECT id, name, config, position FROM saved_views WHERE user_id = ? ORDER BY position, id`, [req.user.id]);
    res.json({ views: rows.map(shape) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to load saved views' });
  }
});

router.post('/', async (req, res) => {
  const name = readName(req.body && req.body.name);
  if (name.error) return res.status(400).json({ error: name.error, code: 'invalid_view_name' });
  const config = readConfig(req.body && req.body.config);
  if (config.error) return res.status(400).json({ error: config.error, code: 'invalid_view_config' });
  try {
    const { count, last } = await db.get(`SELECT COUNT(*) AS count, MAX(position) AS last FROM saved_views WHERE user_id = ?`, [req.user.id]);
    if (count >= VIEW_LIMIT) return res.status(400).json({ error: `You can save at most ${VIEW_LIMIT} views`, code: 'too_many_views', params: { max: VIEW_LIMIT } });
    const position = (last ?? -1) + 1;
    const result = await db.run(
      `INSERT INTO saved_views (user_id, name, config, position) VALUES (?, ?, ?, ?)`,
      [req.user.id, name.value, config.value, position]
    );
    res.status(201).json({ view: { id: result.lastID, name: name.value, position, config: JSON.parse(config.value) } });
  } catch (error) {
    if (isDuplicate(error)) return res.status(409).json({ error: 'You already have a view with that name', code: 'view_name_taken' });
    console.error(error);
    res.status(500).json({ error: 'Failed to save the view' });
  }
});

router.put('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid view id' });
  const sets = [];
  const params = [];
  if (req.body && req.body.name !== undefined) {
    const name = readName(req.body.name);
    if (name.error) return res.status(400).json({ error: name.error, code: 'invalid_view_name' });
    sets.push('name = ?');
    params.push(name.value);
  }
  if (req.body && req.body.config !== undefined) {
    const config = readConfig(req.body.config);
    if (config.error) return res.status(400).json({ error: config.error, code: 'invalid_view_config' });
    sets.push('config = ?');
    params.push(config.value);
  }
  if (req.body && req.body.position !== undefined) {
    const position = Number(req.body.position);
    if (!Number.isInteger(position) || position < 0) return res.status(400).json({ error: 'position must be a whole number' });
    sets.push('position = ?');
    params.push(position);
  }
  if (!sets.length) return res.status(400).json({ error: 'Nothing to change' });
  try {
    const result = await db.run(`UPDATE saved_views SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`, [...params, id, req.user.id]);
    if (!result.changes) return res.status(404).json({ error: 'View not found' });
    res.json({ view: shape(await db.get(`SELECT id, name, config, position FROM saved_views WHERE id = ?`, [id])) });
  } catch (error) {
    if (isDuplicate(error)) return res.status(409).json({ error: 'You already have a view with that name', code: 'view_name_taken' });
    console.error(error);
    res.status(500).json({ error: 'Failed to update the view' });
  }
});

router.delete('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid view id' });
  try {
    const result = await db.run(`DELETE FROM saved_views WHERE id = ? AND user_id = ?`, [id, req.user.id]);
    if (!result.changes) return res.status(404).json({ error: 'View not found' });
    res.json({ message: 'View deleted' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to delete the view' });
  }
});

module.exports = router;
