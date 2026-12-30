import { joinNames } from './translate.js';
import { ApiError } from './request.js';

// What to show for a failed API call. Server errors carry an English `error`
// (for logs, scripts and older clients) and, for the ones a user commonly meets,
// a stable `code` plus any `params` its sentence needs. A known code is shown in
// the interface language; an unknown one falls back to the server's own words,
// and a body with neither to the caller's message.
const KEYS = {
  friends_terms: 'apiError.friendsTerms',
  friend_words: 'apiError.friendWords',
  username_words: 'apiError.usernameWords',
  wrong_username: 'apiError.wrongUsername',
  last_admin: 'apiError.lastAdmin',
  card_not_found: 'apiError.cardNotFound',
  cert_in_use: (p) => (p && p.name ? 'apiError.certInUseAs' : 'apiError.certInUse'),
  add_failed: 'apiError.addFailed',
  entry_not_found: 'apiError.entryNotFound',
  printing_other_game: 'apiError.printingOtherGame',
  invalid_market_value: 'apiError.invalidMarketValue',
  invalid_added_at: 'apiError.invalidAddedAt',
  update_failed: 'apiError.updateFailed',
  delete_failed: 'apiError.deleteFailed',
  compartment_full: 'apiError.compartmentFull',
  rate_limited: 'apiError.rateLimited',
  owner_only: 'apiError.ownerOnly',
  collection_gone: 'apiError.collectionGone',
  user_not_found: 'apiError.userNotFound',
  member_self: 'apiError.memberSelf',
  provider_unavailable: 'apiError.providerUnavailable',
  page_locked: 'apiError.pageLocked',
  page_not_allowed: 'loc.moveRuleMismatch',
  plan_not_by_hand: 'apiError.planNotByHand',
  plan_not_allowed: 'apiError.planNotAllowed',
  pocket_taken: 'apiError.pocketTaken',
  pocket_planned: 'apiError.pocketPlanned',
  resort_changed: 'apiError.resortChanged',
  trash_place_gone: 'apiError.trashPlaceGone',
  trash_page_gone: 'apiError.trashPageGone',
  trash_art_taken: 'apiError.trashArtTaken',
  binder_locked: 'apiError.binderLocked',
  location_name_taken: 'apiError.locationNameTaken',
  last_compartment: 'apiError.lastCompartment',
  import_too_many_rows: 'apiError.importTooManyRows',
  import_empty: 'apiError.importEmpty',
  import_invalid: 'apiError.importInvalid',
  import_no_match: 'apiError.importNoMatch',
  import_failed: 'apiError.importFailed',
  import_mapping_invalid: (p) => (p && p.column ? 'importer.errMappingColumn' : 'importer.errMappingInvalid'),
  import_mapping_incomplete: 'importer.mapNeeded',
  import_certs_owned: 'importer.errCertsOwned',
  import_no_copies: 'importer.errNoCopies',
  import_too_many_copies: 'apiError.importTooManyCopies',
  import_place_gone: 'apiError.importPlaceGone',
  csv_no_headers: 'apiError.csvNoHeaders',
  manabox_empty: 'apiError.manaboxEmpty',
  manabox_no_match: 'apiError.manaboxNoMatch',
  share_not_found: 'apiError.shareNotFound',
  share_no_locations: 'apiError.shareNoLocations',
  container_not_found: 'apiError.containerNotFound',
  deck_name_required: 'apiError.deckNameRequired',
  deck_not_enough_cards: 'apiError.deckNotEnoughCards',
  invalid_credentials: 'apiError.invalidCredentials',
  registration_disabled: 'apiError.registrationDisabled',
  username_taken: 'apiError.usernameTaken',
  wrong_password: 'apiError.wrongPassword',
  restore_too_many_cards: 'apiError.restoreTooManyCards',
  restore_claimed_units: 'apiError.restoreClaimedUnits',
  api_key_shown_once: 'apiError.apiKeyShownOnce',
  card_in_use: 'customCard.errInUse',
  // Trades and gifts between members (routes/transfers.js) and deals recorded
  // with people outside Bindarr. The generic codes (not_found, invalid,
  // server_error) are worded for any route that answers with them.
  not_found: 'apiError.notFound',
  invalid: 'apiError.invalid',
  server_error: 'apiError.serverError',
  forbidden: 'apiError.forbidden',
  not_pending: 'apiError.notPending',
  needs_counter: 'apiError.needsCounter',
  already_owned: 'apiError.alreadyOwned',
  name_taken: 'apiError.nameTaken',
  trades_disabled: 'apiError.tradesDisabled',
  api_key_refused: 'apiError.apiKeyRefused',
  too_many_pending: (p) => (p && p.max != null ? 'apiError.tooManyPendingMax' : 'apiError.tooManyPending'),
  asset_changed: 'apiError.assetChanged',
  deck_allocated: (p) => (p && p.decks ? 'apiError.deckAllocatedNamed' : 'apiError.deckAllocated'),
  unit_claimed: 'apiError.unitClaimed',
  // Adding and editing copies, their history, tags, saved views and valuation
  // (routes/collection, setCompletion.js, tags.js, views.js, auth.js settings).
  printing_not_in_game: 'apiError.printingNotInGame',
  edit_failed: 'apiError.editFailed',
  undo_not_found: 'apiError.undoNotFound',
  no_copy: 'apiError.noCopy',
  catalogue_pending: 'apiError.cataloguePending',
  tag_name_taken: 'apiError.tagNameTaken',
  too_many_tags: 'apiError.tooManyTags',
  view_name_taken: 'apiError.viewNameTaken',
  too_many_views: 'apiError.tooManyViews',
  invalid_condition_factors: 'apiError.invalidConditionFactors',
  // Packs (routes/packs.js).
  packs_unavailable: 'packs.errUnavailable',
  pack_not_found: 'packs.errGone',
  // What a slab's number is of (routes/collection/search.js asks PSA).
  psa_no_key: 'apiError.psaNoKey',
  psa_key_refused: 'apiError.psaKeyRefused',
  psa_unknown: 'apiError.psaUnknown',
  psa_limit: 'apiError.psaLimit',
  psa_no_answer: 'apiError.psaNoAnswer',
  // The Friends page (routes/friends.js).
  friends_off: 'apiError.friendsOff',
  friends_off_here: 'apiError.friendsOffHere',
  friends_here_only: 'apiError.friendsHereOnly',
  friends_full: 'apiError.friendsFull',
  friends_already: 'apiError.friendsAlready',
  friend_gone: 'apiError.friendGone',
  friend_request_gone: 'apiError.friendRequestGone',
  friend_not_here: 'apiError.friendNotHere',
  friend_post_gone: 'apiError.friendPostGone',
  friend_cards_gone: 'apiError.friendCardsGone',
  friend_blocked: 'apiError.friendBlocked',
  friend_name_needed: 'apiError.friendNameNeeded',
  friend_no_address: 'apiError.friendNoAddress',
  friend_box_empty: 'apiError.friendBoxEmpty',
  friend_box_unshared: 'apiError.friendBoxUnshared',
  friend_trade_gone: 'apiError.friendTradeGone',
  friend_trade_changed: 'apiError.friendTradeChanged',
  friend_trade_short: 'apiError.friendTradeShort',
  friend_trade_empty: 'apiError.friendTradeEmpty',
  friend_trade_big: 'apiError.friendTradeBig',
  friend_trade_many: 'apiError.friendTradeMany',
  friend_code_none: 'apiError.friendCodeNone',
  friend_code_damaged: 'apiError.friendCodeDamaged',
  friend_code_expired: 'apiError.friendCodeExpired',
  friend_code_own: 'apiError.friendCodeOwn',
  friend_code_used: 'apiError.friendCodeUsed',
  // The PWA answers a write made offline itself (utils/offline.js).
  offline: 'offline.writeBlocked',
  // utils/waiting.js, and the server's word on a change that was sent twice.
  not_sent_yet: 'apiError.notSentYet',
  too_late: 'apiError.tooLate',
  change_running: 'apiError.notSentYet',
};

// What a sentence needs that a body carries beside `params` rather than in it.
const BODY_PARAMS = {
  // { decks: ['Mew box', ...] } (also in params): the checked-out decks holding
  // the copies, named in a list, counted for the sentence's plural.
  deck_allocated: (body) => {
    const given = Array.isArray(body.decks) ? body.decks : body.params?.decks;
    const names = Array.isArray(given) ? given.filter(name => typeof name === 'string' && name) : [];
    return names.length ? { decks: joinNames(names), count: names.length } : { decks: undefined };
  },
};

const has = (table, code) => typeof code === 'string' && Object.prototype.hasOwnProperty.call(table, code);

function paramsOf(body) {
  const extra = has(BODY_PARAMS, body.code) ? BODY_PARAMS[body.code](body) : {};
  return { ...(body.params && typeof body.params === 'object' ? body.params : {}), ...extra };
}

// The translation key for a body's code, or null.
export const apiErrorKey = (body) => {
  const entry = body && typeof body === 'object' && has(KEYS, body.code) ? KEYS[body.code] : null;
  return typeof entry === 'function' ? entry(paramsOf(body)) : entry || null;
};

export function apiErrorText(t, body, fallbackKey, fallbackVars) {
  const key = apiErrorKey(body);
  if (key) {
    // Params are data from the server; strings so a cert number is never
    // regrouped as if it were a quantity.
    const params = Object.fromEntries(Object.entries(paramsOf(body)).map(([k, v]) => [k, typeof v === 'number' && k !== 'count' && k !== 'max' ? String(v) : v]));
    return t(key, params);
  }
  if (body && typeof body.error === 'string' && body.error) return body.error;
  return t(fallbackKey, fallbackVars);
}

// The same for what fetchJson and sendJson throw: a refusal says why. A request
// that never got an answer, or that broke the server (a 500, whose English says
// only that it failed), is logged and shows the caller's message.
export function failureText(t, err, key) {
  if (err instanceof ApiError && (err.status !== 500 || apiErrorKey(err.body))) return apiErrorText(t, err.body, key);
  console.error(err);
  return t(key);
}
