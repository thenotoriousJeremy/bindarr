// A user's tags: their own labels for copies ("Trade box 2", "Grading queue",
// "Cube"). Which copies carry a tag is set through the edit engine
// (POST /collection/edit, tags_add / tags_remove), so tagging is undoable like any
// other edit; this router names, colours, shares and deletes the tags themselves.
//
//   GET    /api/tags         the user's tags, with how many copies carry each
//   POST   /api/tags         { name, color? }
//   PUT    /api/tags/:id     { name?, color?, shared? }
//   DELETE /api/tags/:id     the tag; its copies stay, untagged
'use strict';

const express = require('express');
const db = require('../db');

const router = express.Router();

const NAME_MAX = 40;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const TAG_LIMIT = 500;

function readName(value) {
  if (typeof value !== 'string') return { error: 'name is required' };
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'name is required' };
  if (name.length > NAME_MAX) return { error: `A tag name can be at most ${NAME_MAX} characters` };
  return { value: name };
}

const isDuplicate = (error) => /UNIQUE constraint failed: tags\.user_id, tags\.name/.test(String(error && error.message));

async function tagList(userId) {
  return db.all(
    `SELECT t.id, t.name, t.color, COALESCE(t.shared, 0) AS shared,
            (SELECT COUNT(*) FROM collection_tags ct JOIN collection c ON c.id = ct.collection_id
              WHERE ct.tag_id = t.id AND c.user_id = t.user_id) AS count
       FROM tags t WHERE t.user_id = ? ORDER BY t.name COLLATE NOCASE`,
    [userId]
  );
}

router.get('/', async (req, res) => {
  try {
    res.json({ tags: await tagList(req.user.id) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to load tags' });
  }
});

router.post('/', async (req, res) => {
  const name = readName(req.body && req.body.name);
  if (name.error) return res.status(400).json({ error: name.error, code: 'invalid_tag_name' });
  const color = req.body && req.body.color;
  if (color != null && !COLOR.test(String(color))) return res.status(400).json({ error: 'color must look like #3B82F6' });
  try {
    const { count } = await db.get(`SELECT COUNT(*) AS count FROM tags WHERE user_id = ?`, [req.user.id]);
    if (count >= TAG_LIMIT) return res.status(400).json({ error: `You can have at most ${TAG_LIMIT} tags`, code: 'too_many_tags', params: { max: TAG_LIMIT } });
    const result = await db.run(
      `INSERT INTO tags (user_id, name, color, created_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)`,
      [req.user.id, name.value, color || '#3B82F6']
    );
    res.status(201).json({ tag: { id: result.lastID, name: name.value, color: color || '#3B82F6', shared: 0, count: 0 } });
  } catch (error) {
    if (isDuplicate(error)) return res.status(409).json({ error: 'You already have a tag with that name', code: 'tag_name_taken' });
    console.error(error);
    res.status(500).json({ error: 'Failed to create the tag' });
  }
});

router.put('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid tag id' });
  const sets = [];
  const params = [];
  if (req.body && req.body.name !== undefined) {
    const name = readName(req.body.name);
    if (name.error) return res.status(400).json({ error: name.error, code: 'invalid_tag_name' });
    sets.push('name = ?');
    params.push(name.value);
  }
  if (req.body && req.body.color !== undefined) {
    if (!COLOR.test(String(req.body.color))) return res.status(400).json({ error: 'color must look like #3B82F6' });
    sets.push('color = ?');
    params.push(req.body.color);
  }
  if (req.body && req.body.shared !== undefined) {
    sets.push('shared = ?');
    params.push(req.body.shared ? 1 : 0);
  }
  if (!sets.length) return res.status(400).json({ error: 'Nothing to change' });
  try {
    const result = await db.run(`UPDATE tags SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`, [...params, id, req.user.id]);
    if (!result.changes) return res.status(404).json({ error: 'Tag not found' });
    const tag = (await tagList(req.user.id)).find(t => t.id === id);
    res.json({ tag });
  } catch (error) {
    if (isDuplicate(error)) return res.status(409).json({ error: 'You already have a tag with that name', code: 'tag_name_taken' });
    console.error(error);
    res.status(500).json({ error: 'Failed to update the tag' });
  }
});

router.delete('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid tag id' });
  try {
    const result = await db.withTransaction(async () => {
      await db.run(`DELETE FROM collection_tags WHERE tag_id IN (SELECT id FROM tags WHERE id = ? AND user_id = ?)`, [id, req.user.id]);
      return db.run(`DELETE FROM tags WHERE id = ? AND user_id = ?`, [id, req.user.id]);
    });
    if (!result.changes) return res.status(404).json({ error: 'Tag not found' });
    res.json({ message: 'Tag deleted' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to delete the tag' });
  }
});

module.exports = router;
