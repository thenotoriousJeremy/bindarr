// When each friend on another server is called.
//
// Every five minutes or so, and at once when there is something to tell them. A friend
// who calls here has just been exchanged with, so our own call to them is put off: of
// two servers that can both reach each other, whichever called last keeps calling and
// the other only takes over if that stops. One that does not answer is tried less and
// less often, down to four times a day.
//
// One timer, set for whoever is due first, and none at all while nobody has a friend
// elsewhere. The plan is in memory: a restart calls everybody within the first minute, or
// at five a second where that would be more.
'use strict';

const db = require('../db');
const backgroundWork = require('../utils/backgroundWork');
const contact = require('./contact');
const { call } = require('./exchange');
const { onChange } = require('./links');
const { profileOf } = require('./profile');
const { abortAll } = require('./transport');

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const EVERY_MS = 5 * MINUTE;
const LOOKING_MS = 8 * SECOND;       // to a friend who is looking around here, and can only wait for us
const LOOKED_MS = 2 * MINUTE;        // which they are for this long after their last question
const THEIR_TURN_MS = 8 * MINUTE;    // more than their longest wait, so they stay the one who calls
const BACK_OFF = [1, 2, 5, 15, 60, 180, 360].map(minutes => minutes * MINUTE);
const AT_ONCE = 4;
const START_EACH_MS = 200;

const plan = new Map();   // friend_links.id -> { userId, next, failures, busy, again }
let timer = null;
let running = false;
let active = 0;

// Spread out, so that servers which started together, or friends of one server, do not
// all call on the same second for ever after.
const around = (ms) => ms * (0.8 + Math.random() * 0.4);

function arm() {
  clearTimeout(timer);
  timer = null;
  if (!running || active >= AT_ONCE) return;
  let next = Infinity;
  for (const entry of plan.values()) if (!entry.busy && entry.next < next) next = entry.next;
  if (next === Infinity) return;
  // Outside any transaction it is armed from: its work is its own.
  timer = db.outsideTransaction(() => setTimeout(tick, Math.max(0, next - Date.now())));
  if (timer.unref) timer.unref();
}

function tick() {
  const now = Date.now();
  const due = [...plan].filter(([, entry]) => !entry.busy && entry.next <= now).sort(([, a], [, b]) => a.next - b.next);
  for (const [id, entry] of due.slice(0, AT_ONCE - active)) visit(id, entry);
  arm();
}

const CALLABLE = `l.local_user_id IS NULL AND l.address IS NOT NULL AND l.status IN ('asked', 'friends', 'leaving')`;

async function visit(id, entry) {
  entry.busy = true;
  entry.again = false;
  active++;
  try {
    const result = await backgroundWork.start('friends exchange', async () => {
      const link = await db.get(`SELECT l.* FROM friend_links l WHERE l.id = ? AND ${CALLABLE}`, [id]);
      const profile = link && await profileOf(link.user_id);
      return profile && profile.enabled ? call(profile, link) : { link: null };
    });
    if (!result.link) plan.delete(id);
    entry.failures = 0;
    const looking = Date.now() - (contact.of(id).lookedAt || 0) < LOOKED_MS;
    entry.next = Date.now() + (result.more ? SECOND : looking ? LOOKING_MS : around(EVERY_MS));
  } catch (error) {
    if (!running) return;
    // A CallError is about them, and says so on the Friends page. Anything else is ours.
    contact.note(id, { triedAt: Date.now(), problem: error.problem || 'failed' });
    if (!error.problem) console.error('friends: an exchange failed:', error);
    entry.next = Date.now() + around(BACK_OFF[Math.min(entry.failures, BACK_OFF.length - 1)]);
    entry.failures++;
  } finally {
    entry.busy = false;
    active--;
    if (entry.again && !entry.failures) entry.next = Date.now();
    arm();
  }
}

// Read an account's friends again: some were added or removed, or moved. `soon` is one
// to call now whatever the plan says.
async function replan(userId, soon = null) {
  const rows = await db.all(
    `SELECT l.id FROM friend_links l JOIN friend_profiles p ON p.user_id = l.user_id AND p.enabled = 1
      WHERE l.user_id = ? AND ${CALLABLE}`, [userId]
  );
  if (!running) return;
  const ids = new Set(rows.map(row => row.id));
  for (const [id, entry] of plan) if (entry.userId === userId && !ids.has(id)) plan.delete(id);
  for (const id of ids) {
    const entry = plan.get(id);
    if (!entry) plan.set(id, { userId, next: Date.now(), failures: 0, busy: false, again: false });
    else if (id === soon) { entry.next = Date.now(); entry.again = true; }
  }
  arm();
}

// This account has news: tell everybody who has been answering.
function wake(userId) {
  if (!running) return;
  for (const entry of plan.values()) {
    if (entry.userId !== userId || entry.failures) continue;
    if (entry.busy) entry.again = true;
    else entry.next = Math.min(entry.next, Date.now() + Math.random() * 2 * SECOND);
  }
  arm();
}

// A friend has just called here.
function heardFrom(id) {
  const entry = plan.get(id);
  if (!entry) return;
  entry.failures = 0;
  entry.next = Date.now() + THEIR_TURN_MS;
  arm();
}

// Try one friend again now, as asked for on the Friends page.
function callNow(id) {
  const entry = plan.get(id);
  if (!entry) return false;
  entry.failures = 0;
  if (entry.busy) entry.again = true;
  else entry.next = Date.now();
  arm();
  return true;
}

async function start() {
  running = true;
  onChange((userId, soon) => {
    replan(userId, soon).catch(error => console.error('friends: could not plan calls:', error.message));
  });
  const rows = await db.all(
    `SELECT l.id, l.user_id FROM friend_links l JOIN friend_profiles p ON p.user_id = l.user_id AND p.enabled = 1 WHERE ${CALLABLE}`
  );
  const spread = Math.max(MINUTE, rows.length * START_EACH_MS);
  for (const row of rows) {
    if (!plan.has(row.id)) {
      plan.set(row.id, { userId: row.user_id, next: Date.now() + Math.random() * spread, failures: 0, busy: false, again: false });
    }
  }
  arm();
}

function stop() {
  running = false;
  clearTimeout(timer);
  timer = null;
  plan.clear();
  onChange(null);
  abortAll();
}

module.exports = { start, stop, replan, wake, heardFrom, callNow };
