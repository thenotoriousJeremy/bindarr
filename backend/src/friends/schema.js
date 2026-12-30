// The friends feed's tables (docs/friends.md has how they fit together).
//
// In a file of their own rather than db/schema.js: nothing else in Bindarr reads
// them, and initDb creates them with one line. Times are epoch milliseconds, not
// CURRENT_TIMESTAMP: they are compared with times that came from other servers.
'use strict';

const db = require('../db/connection');

const STATEMENTS = [
  // One row per account that has ever had Friends on. The key pair IS the
  // account to its friends: whoever holds secret_key can post as it, so it never
  // leaves the server except in the owner's own full backup.
  //   log_id        names this run of `seq` ("<epoch>.<random>"); a restore starts a
  //                 new one, which tells friends to read from the beginning again
  //   seq           the last change number handed out (posts, retractions, reactions)
  //   event_cursor  the last collection_events row the composer has read
  //   ask_over      hold a card worth more than this for approval; 0 asks about
  //                 every card, NULL about none
  //   open_here     members of this server become friends by adding this account, with no
  //                 yes needed. On for whoever turns Friends on and is told so there; off for
  //                 an account that had it on before there was a choice
  //   by_server     on because everybody here is (friends/members.js); 0 once its owner has
  //                 chosen anything themselves
  //   games         JSON list of the games to post; NULL is every game
  //   carries       holds friends' sealed posts for each other (friends/mail.js)
  //   opens         JSON list of what friends may look at (friends/shelf.js OPENS); NULL is
  //                 nothing, which is how it starts
  //   picture       the account's picture, by its id in friend_pictures; NULL is none
  //   closed        its owner turned the feed off, so the app does not offer its tab either
  //   follow_offered  "Follow Jeremy" has been put to them once (friends/follow.js)
  //   terms_at      when its owner agreed to the terms (TERMS.md); until then nothing of
  //                 theirs is posted or shown (friends/people.js agreedOn)
  //   wants_version which state of the wishlist `friend_inbox.wants` was worked out for
  `CREATE TABLE IF NOT EXISTS friend_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    public_key TEXT NOT NULL UNIQUE,
    secret_key TEXT NOT NULL,
    log_id TEXT NOT NULL,
    seq INTEGER NOT NULL DEFAULT 0,
    event_cursor INTEGER NOT NULL DEFAULT 0,
    listed INTEGER NOT NULL DEFAULT 1,
    open_here INTEGER NOT NULL DEFAULT 0,
    by_server INTEGER NOT NULL DEFAULT 0,
    games TEXT,
    share_trades INTEGER NOT NULL DEFAULT 1,
    ask_over REAL,
    ask_currency TEXT NOT NULL DEFAULT 'USD',
    carries INTEGER NOT NULL DEFAULT 0,
    opens TEXT,
    picture TEXT,
    closed INTEGER NOT NULL DEFAULT 0,
    follow_offered INTEGER NOT NULL DEFAULT 0,
    terms_at INTEGER,
    wants_version TEXT,
    created_at INTEGER NOT NULL
  )`,

  // One row per friend, from one account's side.
  //   local_user_id  set for a friend on this server: posts reach them in the
  //                  database, with no exchange at all
  //   status         asked    I added them; they have not answered yet
  //                  asking   they (on this server) added me; waiting for my answer
  //                  friends
  //                  blocked  they are told nothing, and look unknown to us
  //                  leaving  I removed them; kept until their server has been told
  //                  following  no friend: public posts this account reads (friends/follow.js)
  //   secret         the one-time secret from their friend code, until they answer
  //   log_id, seq    how far this account has read the friend's changes
  //   acked          how far the friend has read ours
  //   clock          the newest message of theirs acted on, so a replayed older one
  //                  cannot put an old name or address back
  //   mailed_*       what the last sealed post left with a mutual friend covered
  //   fresh          they added this account without asking, and it has not been noted yet
  //   picture        the picture of a friend elsewhere, by its id in friend_pictures
  //   picture_told   which of ours they last said they have ('' for none)
  //   news_from      their posts from before this are there to read, but are not news:
  //                  when they became friends, or when all of it had to be read again
  `CREATE TABLE IF NOT EXISTS friend_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key TEXT NOT NULL,
    local_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    status TEXT NOT NULL CHECK (status IN ('asked', 'asking', 'friends', 'blocked', 'leaving', 'following')),
    name TEXT NOT NULL,
    nickname TEXT,
    address TEXT,
    secret TEXT,
    muted INTEGER NOT NULL DEFAULT 0,
    fresh INTEGER NOT NULL DEFAULT 0,
    picture TEXT,
    picture_told TEXT,
    log_id TEXT,
    seq INTEGER NOT NULL DEFAULT 0,
    acked INTEGER NOT NULL DEFAULT 0,
    clock INTEGER NOT NULL DEFAULT 0,
    carries INTEGER NOT NULL DEFAULT 0,
    direct_at INTEGER,
    mail_at INTEGER,
    mailed_seq INTEGER NOT NULL DEFAULT 0,
    mailed_ack INTEGER NOT NULL DEFAULT 0,
    mailed_at INTEGER,
    news_from INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE (user_id, public_key)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_friend_links_local ON friend_links(local_user_id) WHERE local_user_id IS NOT NULL`,

  // Profile pictures, each once, under the hash of itself (friends/pictures.js).
  `CREATE TABLE IF NOT EXISTS friend_pictures (
    id TEXT PRIMARY KEY,
    image TEXT NOT NULL
  )`,

  // A friend code's one-time secret, kept as a hash. Used once, then deleted.
  `CREATE TABLE IF NOT EXISTS friend_invites (
    hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_friend_invites_user ON friend_invites(user_id)`,

  // Posts: the account's own (link_id NULL), which its friends on this server read
  // from this same row, and the ones another server sent it (link_id is the friend).
  // A received post belongs to the one account it was sent to, even when two people
  // here have the same friend: a message only proves its sender to its recipient
  // (friends/keys.js), so one member's copy must never be what another one reads.
  //   state  open   the sitting still going on: entries, no content yet
  //          held   waits for its owner's approval
  //          live   posted
  //          gone   taken back; kept so friends who have it are told
  //   head   what the feed shows (counts, the best few cards), as JSON
  //   box    the container (locations.id) the account's own post shows (friends/share.js).
  //          No foreign key: the post stays when the container goes
  //   cards  every card of it, as JSON. Last, so a feed page never reads it.
  `CREATE TABLE IF NOT EXISTS friend_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    link_id INTEGER REFERENCES friend_links(id) ON DELETE CASCADE,
    post_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('open', 'held', 'live', 'gone')),
    seq INTEGER,
    stale INTEGER NOT NULL DEFAULT 0,
    opened_at INTEGER,
    at INTEGER NOT NULL,
    box INTEGER,
    head TEXT,
    cards TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_friend_posts_box ON friend_posts(user_id, box) WHERE box IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_posts_own ON friend_posts(user_id, post_id) WHERE link_id IS NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_posts_received ON friend_posts(link_id, post_id) WHERE link_id IS NOT NULL`,
  // What a friend has not read yet: the exchange's only query over posts.
  `CREATE INDEX IF NOT EXISTS idx_friend_posts_log ON friend_posts(user_id, seq) WHERE seq IS NOT NULL`,
  // SQLite uses this one only for a query that has the same condition word for word, so
  // every lookup of an open or held post says both: state IN ('open', 'held') AND state = ...
  `CREATE INDEX IF NOT EXISTS idx_friend_posts_waiting ON friend_posts(user_id) WHERE state IN ('open', 'held')`,

  // Which copies a post is about, so one deleted or corrected later is taken out of
  // it or corrected there. entry_id is a collection row's id, which is never reused;
  // no foreign key, because a copy that was sold stays in the post it was in.
  `CREATE TABLE IF NOT EXISTS friend_post_entries (
    entry_id INTEGER PRIMARY KEY,
    post INTEGER NOT NULL REFERENCES friend_posts(id) ON DELETE CASCADE,
    via TEXT NOT NULL,
    card TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_friend_post_entries_post ON friend_post_entries(post)`,

  // Who sees which post: one row per reader, the author included. This is the feed.
  //   at      its place in this reader's feed (friends/delivery.js)
  //   hidden  1 by the reader, 2 because its author is muted
  //   wants   the cards of it on the reader's wishlist, as JSON; NULL for none
  `CREATE TABLE IF NOT EXISTS friend_inbox (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    post INTEGER NOT NULL REFERENCES friend_posts(id) ON DELETE CASCADE,
    link_id INTEGER REFERENCES friend_links(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0,
    wants TEXT,
    PRIMARY KEY (post, user_id)
  ) WITHOUT ROWID`,
  // The feed, newest first, as one index range (and everything else that is about one
  // reader's rows); the wishlist view of it; and the unread count, over an index that
  // holds only what is unread.
  `CREATE INDEX IF NOT EXISTS idx_friend_inbox_feed ON friend_inbox(user_id, hidden, at, post)`,
  `CREATE INDEX IF NOT EXISTS idx_friend_inbox_wants ON friend_inbox(user_id, at, post) WHERE hidden = 0 AND wants IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_friend_inbox_unseen ON friend_inbox(user_id) WHERE seen = 0 AND hidden = 0`,
  `CREATE INDEX IF NOT EXISTS idx_friend_inbox_link ON friend_inbox(link_id, at, post) WHERE link_id IS NOT NULL`,

  // One reaction per person per post. `who` is the reactor's public key.
  //   user_id   the account here that reacted; NULL for a friend elsewhere
  //   link_id   the friend it goes to (ours, to a post of theirs) or came from
  //             (theirs, to a post of ours); NULL between two accounts here
  //   seq       ours, for a post on another server: its place in our changes
  //   news_for  the post's author until they have seen it, NULL from then on. Only a new
  //             row sets it, so somebody who keeps changing their mind is news once
  // Taken back, the row stays with a NULL reaction until the post goes.
  `CREATE TABLE IF NOT EXISTS friend_reactions (
    post INTEGER NOT NULL REFERENCES friend_posts(id) ON DELETE CASCADE,
    who TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    link_id INTEGER REFERENCES friend_links(id) ON DELETE CASCADE,
    reaction TEXT,
    seq INTEGER,
    at INTEGER NOT NULL,
    news_for INTEGER,
    PRIMARY KEY (post, who)
  ) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS idx_friend_reactions_log ON friend_reactions(link_id, seq) WHERE link_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_friend_reactions_user ON friend_reactions(user_id) WHERE user_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_friend_reactions_news ON friend_reactions(news_for, at) WHERE news_for IS NOT NULL`,

  // Trade requests, each side's own row for the same trade (friends/trades.js).
  //   trade_id    the same on both sides
  //   mine        this account made the request
  //   state       open, accepted, declined or cancelled, as far as this side knows
  //   give, want  the cards this account gives and gets, as JSON
  //   note        from whoever asked, `answer` from whoever was asked
  //   done        this side has recorded the cards as swapped; `their_done`, the other
  //   said_yes    this account answered yes to their request (friends/trades.js)
  //   seq         our last word on it, for a friend elsewhere: its place in our changes
  //   news        something the other side did that this one has not seen yet
  //   hidden      cleared from the list by its owner
  `CREATE TABLE IF NOT EXISTS friend_trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    link_id INTEGER NOT NULL REFERENCES friend_links(id) ON DELETE CASCADE,
    trade_id TEXT NOT NULL,
    mine INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('open', 'accepted', 'declined', 'cancelled')),
    seq INTEGER,
    done INTEGER NOT NULL DEFAULT 0,
    their_done INTEGER NOT NULL DEFAULT 0,
    said_yes INTEGER NOT NULL DEFAULT 0,
    news INTEGER NOT NULL DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0,
    at INTEGER NOT NULL,
    changed_at INTEGER NOT NULL,
    note TEXT,
    answer TEXT,
    give TEXT NOT NULL,
    want TEXT NOT NULL,
    UNIQUE (link_id, trade_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_friend_trades_user ON friend_trades(user_id, changed_at)`,
  `CREATE INDEX IF NOT EXISTS idx_friend_trades_log ON friend_trades(link_id, seq) WHERE seq IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_friend_trades_news ON friend_trades(user_id) WHERE news = 1`,

  // Sealed posts this account holds for two of its friends who cannot reach each
  // other: one slot per pair, each new one replacing the last. Unreadable here.
  `CREATE TABLE IF NOT EXISTS friend_mail (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    from_link INTEGER NOT NULL REFERENCES friend_links(id) ON DELETE CASCADE,
    to_link INTEGER NOT NULL REFERENCES friend_links(id) ON DELETE CASCADE,
    mail_id TEXT NOT NULL,
    size INTEGER NOT NULL,
    at INTEGER NOT NULL,
    envelope TEXT NOT NULL,
    UNIQUE (to_link, from_link)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_friend_mail_from ON friend_mail(from_link)`,
  `CREATE INDEX IF NOT EXISTS idx_friend_mail_user ON friend_mail(user_id)`,

  // What members reported, for the admins (GET /api/friends/reports).
  `CREATE TABLE IF NOT EXISTS friend_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    friend_name TEXT NOT NULL,
    friend_key TEXT NOT NULL,
    friend_address TEXT,
    reason TEXT,
    head TEXT,
    post INTEGER,
    created_at INTEGER NOT NULL
  )`,
];

// A table made before 'following' was a status refuses it. SQLite cannot change a CHECK, and
// making the table anew would mean the same for everything that refers to it. Its text can
// be changed where it is kept, which SQLite's documentation allows for a constraint that
// every row there already meets (lang_altertable.html, section 7).
async function allowFollowing() {
  const { sql } = await db.get(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'friend_links'`);
  if (sql.includes("'following'")) return;
  await db.withTransaction(async () => {
    await db.run('PRAGMA writable_schema = ON');
    try {
      await db.run(
        `UPDATE sqlite_master SET sql = replace(sql, '''leaving'')', '''leaving'', ''following'')') WHERE type = 'table' AND name = 'friend_links'`
      );
      const { schema_version: version } = await db.get('PRAGMA schema_version');
      await db.run(`PRAGMA schema_version = ${version + 1}`);
    } finally {
      await db.run('PRAGMA writable_schema = RESET');   // and read it again
    }
  });
}

// Called by initDb. Through db/connection rather than db.js, which is still
// loading while its migrations module is.
async function ensureFriendTables() {
  for (const sql of STATEMENTS) await db.run(sql);
  // Columns from after the tables were first made.
  const FLAG = 'INTEGER NOT NULL DEFAULT 0';
  for (const [table, columns] of [
    ['friend_profiles', { open_here: FLAG, by_server: FLAG, picture: 'TEXT', closed: FLAG, follow_offered: FLAG, terms_at: 'INTEGER' }],
    ['friend_reports', { post: 'INTEGER' }],
    ['friend_links', { fresh: FLAG, picture: 'TEXT', picture_told: 'TEXT' }],
    ['friend_trades', { said_yes: FLAG }],
  ]) {
    const has = new Set((await db.all(`PRAGMA table_info(${table})`)).map(c => c.name));
    for (const [column, type] of Object.entries(columns)) {
      if (has.has(column)) continue;
      // Together: cut off between the two, the second would never run.
      await db.withTransaction(async () => {
        await db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
        // Agreements from before there was a column for them.
        if (column === 'said_yes') await db.run(`UPDATE friend_trades SET said_yes = 1 WHERE mine = 0 AND state = 'accepted'`);
      });
    }
  }
  await allowFollowing();
}

module.exports = { ensureFriendTables };
