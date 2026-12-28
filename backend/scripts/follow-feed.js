#!/usr/bin/env node
// Writes the public file that "Follow Jeremy" reads (src/friends/follow.js). For the
// maintainer: anybody who follows sees what is in it, and so does everybody else.
//
//   docker exec bindarr node scripts/follow-feed.js list <username>
//   docker exec bindarr node scripts/follow-feed.js add <username> <file> <post number> …
//   docker exec bindarr node scripts/follow-feed.js drop <username> <file> <post number> …
//   docker exec bindarr node scripts/follow-feed.js picture <username> <file>
//   node scripts/follow-feed.js …                     (from backend/, without Docker)
//
// `add` puts only the posts it is given into the file, and `drop` takes them out again.
// `picture` puts the account's profile picture there, or takes it out if it has none. It
// publishes nothing itself: the file is to be read through, and then pushed to the
// `follow-feed` branch by hand.
//
// A post goes in as friends see it: the cards' names, sets, pictures, finish, language and
// grade. Never what a card cost or is worth, or its notes. A shared container ("Share a
// container" on the Feed) also says its own name, its note, its pages, and for each card
// where in it it is, its condition and whether it is for trade.
//
// It only reads the database, beside a running server, and like reset-password.js without
// initDb(): API keys cannot reach Friends, so there is no asking the server for it.
'use strict';

const fs = require('fs');
const path = require('path');

// The server's own .env lookup (the top of src/server.js), before the database is opened.
const DOTENV = { override: false, quiet: true };
require('dotenv').config(DOTENV);
require('dotenv').config({ ...DOTENV, path: path.join(__dirname, '..', '.env') });

class Usage extends Error {}
const USAGE = 'Usage: follow-feed.js list <username> | add|drop <username> <file> <post number> … | picture <username> <file>';
const idOf = (number) => `bindarr-post-${number}`;

async function run([command, username, target, ...numbers], say = console.log) {
  if (!['list', 'add', 'drop', 'picture'].includes(command) || !username) throw new Usage(USAGE);
  if (command === 'picture' && (!target || numbers.length)) throw new Usage(USAGE);
  if (['add', 'drop'].includes(command) && (!target || !numbers.length || !numbers.every(n => /^\d+$/.test(n)))) throw new Usage(USAGE);

  // Here and not at the top: db.js opens the database as soon as it is loaded.
  require('./databaseOwner').becomeDatabaseOwner();
  const db = require('../src/db');
  const feed = require('../src/friends/feed');
  const { MAX_BYTES } = require('../src/friends/follow');
  const { imageOf } = require('../src/friends/pictures');
  const { KEEP_MS, SHARED, postOfFriend } = require('../src/friends/cards');
  const user = await db.get('SELECT id FROM users WHERE username = ?', [username.trim().toLowerCase()]);
  if (!user) throw new Error(`Nobody here is called ${username}.`);

  if (command === 'list') {
    let before = null;
    do {
      const { posts, next } = await feed.page(user.id, { filter: 'mine', before });
      for (const post of posts) {
        const names = post.cards.map(card => card.name).join(', ');
        const box = post.kind === SHARED ? `${post.box.name}: ` : '';
        say(`${post.id}\t${new Date(post.at).toISOString().slice(0, 10)}\t${post.kind}\t${post.count} cards\t${box}${names}${post.distinct > post.cards.length ? ', …' : ''}`);
      }
      before = next;
    } while (before);
    return;
  }

  const { posts: old = [], picture: before = null } = fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, 'utf8')) : {};
  const own = command === 'picture' && await db.get('SELECT picture FROM friend_profiles WHERE user_id = ?', [user.id]);
  const picture = command === 'picture' ? own && await imageOf(own.picture) : before;
  const named = new Set(numbers.map(idOf));
  const posts = old.filter(post => !named.has(post.id) && post.at > Date.now() - KEEP_MS);
  if (command === 'add') {
    for (const number of new Set(numbers)) {
      const post = await feed.open(user.id, Number(number));
      if (!post || !post.mine || post.held) throw new Error(`Post ${number} is not one this account has posted. Nothing was written.`);
      const { postId: id, at, head, cards } = postOfFriend({ ...post, id: idOf(number) });
      if (head.box) delete head.box.id;   // this server's number for it
      posts.push({ id, at, ...head, cards });
    }
  }
  posts.sort((a, b) => a.at - b.at);
  const text = `${JSON.stringify({ v: 1, ...(picture ? { picture } : {}), posts }, null, 1)}\n`;
  if (Buffer.byteLength(text) > MAX_BYTES) throw new Error('That is more than followers read (1 MB). Drop a post first. Nothing was written.');
  fs.writeFileSync(target, text);
  say(`${target}: ${posts.length} posts, ${picture ? 'with' : 'no'} picture. Read it through before you push it: it is public.`);
}

module.exports = { run };

if (require.main === module) {
  run(process.argv.slice(2)).then(() => process.exit(0), (error) => {
    console.error(error.message);
    process.exit(error instanceof Usage ? 2 : 1);
  });
}
