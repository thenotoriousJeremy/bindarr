#!/usr/bin/env node
// Writes the public file that "Follow Jeremy" reads (src/friends/follow.js). For the
// maintainer: anybody who follows sees what is in it, and so does everybody else.
//
// It asks a running Bindarr for the posts of the account whose API key it is given, and
// puts into the file only the ones named on the command line. It publishes nothing itself:
// the file is to be read through and then pushed to the `follow-feed` branch by hand.
//
//   BINDARR_URL=https://… BINDARR_API_KEY=… node backend/scripts/follow-feed.js list
//   … node backend/scripts/follow-feed.js add <file> <post number> …
//   … node backend/scripts/follow-feed.js drop <file> <post number> …
//
// A post goes in as friends see it: the cards' names, sets, pictures, finish, language and
// grade. Never what a card cost or is worth, its notes, or where it is kept. A shared
// container is refused, since it says where things are.
'use strict';

const fs = require('fs');
const axios = require('axios');
const { KEEP_MS, SHARED, postOfFriend } = require('../src/friends/cards');

const [command, target, ...numbers] = process.argv.slice(2);
const fail = (message) => { console.error(message); process.exit(1); };
const { BINDARR_URL: server, BINDARR_API_KEY: key } = process.env;
const get = async (path) => (await axios.get(`${server.replace(/\/+$/, '')}/api/friends/${path}`, { headers: { Authorization: `Bearer ${key}` } })).data;
const idOf = (number) => `bindarr-post-${number}`;

async function list() {
  let before = '';
  do {
    const { posts, next } = await get(`feed?filter=mine${before && `&before=${before}`}`);
    for (const post of posts) {
      const names = post.cards.map(card => card.name).join(', ');
      console.log(`${post.id}\t${new Date(post.at).toISOString().slice(0, 10)}\t${post.kind}\t${post.count} cards\t${names}${post.distinct > post.cards.length ? ', …' : ''}`);
    }
    before = next;
  } while (before);
}

async function change() {
  if (!target || !numbers.length || !numbers.every(n => /^\d+$/.test(n))) fail(`Usage: follow-feed.js ${command} <file> <post number> …`);
  const old = fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, 'utf8')).posts : [];
  const named = new Set(numbers.map(idOf));
  const posts = old.filter(post => !named.has(post.id) && post.at > Date.now() - KEEP_MS);
  if (command === 'add') {
    for (const number of numbers) {
      const post = await get(`posts/${number}`);
      if (!post.mine || post.held) fail(`Post ${number} is not one this account has posted.`);
      if (post.kind === SHARED) fail(`Post ${number} is a container, which says where cards are kept. Nothing was written.`);
      const { postId: id, at, head, cards } = postOfFriend({ ...post, id: idOf(number) });
      posts.push({ id, at, ...head, cards });
    }
  }
  posts.sort((a, b) => a.at - b.at);
  fs.writeFileSync(target, `${JSON.stringify({ v: 1, posts }, null, 1)}\n`);
  console.log(`${target}: ${posts.length} posts. Read it through before you push it: it is public.`);
}

if (!['list', 'add', 'drop'].includes(command)) fail('Usage: follow-feed.js list | add <file> <post number> … | drop <file> <post number> …');
if (command !== 'drop' && (!server || !key)) fail('Set BINDARR_URL and BINDARR_API_KEY.');
(command === 'list' ? list() : change()).catch(error => fail(error.response ? `The server answered ${error.response.status}: ${JSON.stringify(error.response.data)}` : error.message));
