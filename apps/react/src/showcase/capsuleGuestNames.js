/**
 * Unique display names for capsule guests.
 *
 * MediaSFU keys a participant by name. Two people joining the same room under
 * the same name is not a cosmetic clash: the second join is refused with a 400,
 * and the SDK then reads the room description off the null body — surfacing as
 * "Cannot read properties of null (reading 'roomRecvIPs')" from deep inside
 * ModernMediasfuGeneric, nowhere near the cause.
 *
 * Every capsule used to fall back to a *constant* — 'Guest' in most of them,
 * 'Paul' in the chat call — so the failure appeared the moment a second guest
 * arrived, which is exactly what a demo does. It read as a rendering bug for a
 * long time: an empty bidding floor, a viewer who could see nobody, a seat that
 * never filled. All of it was one refused join.
 *
 * Names are remembered so a generator never hands out the same one twice. The
 * record lives in localStorage rather than memory because the common demo shape
 * is several *tabs* of one browser — host here, bidder there — which share
 * storage but not module state.
 */

const STORAGE_KEY = 'mediasfu.capsule.guestNames';
// Enough to cover any plausible demo; trimmed FIFO so a long-lived browser does
// not accumulate names from rooms that ended weeks ago.
const MAX_REMEMBERED = 120;

const reserved = new Set();

function storage() {
  // Absent under react-snap's prerender and in tests; both are single-actor, so
  // the in-memory set alone is correct there.
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch (_) {
    // Storage can throw outright when cookies are blocked.
    return null;
  }
}

function remembered() {
  const store = storage();
  if (!store) return [];
  try {
    const raw = JSON.parse(store.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((value) => typeof value === 'string') : [];
  } catch (_) {
    return [];
  }
}

function remember(name) {
  const store = storage();
  if (!store) return;
  try {
    const next = [...remembered().filter((value) => value !== name), name].slice(-MAX_REMEMBERED);
    store.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch (_) {
    // A full or blocked store is not worth failing a join over.
  }
}

/**
 * The SDK strips anything non-alphanumeric and truncates past ten characters.
 * Sanitising here rather than after the fact matters: two different long names
 * can truncate to the same ten characters and collide again, having looked
 * distinct everywhere the UI showed them.
 */
export function sanitizeCapsuleName(value) {
  return String(value || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 10);
}

/**
 * Finds a room/invitation collision using the identity MediaSFU will keep.
 * "Mary Jane", "mary-jane" and "MaryJaneExtra" are therefore the same
 * effective name even though the labels look different in a form.
 */
export function findCapsuleInviteNameConflict(preferred, { participants = [], invitations = [], hostName = '' } = {}) {
  const key = sanitizeCapsuleName(preferred).toLocaleLowerCase();
  if (!key) return '';
  const names = [
    hostName,
    ...(Array.isArray(participants) ? participants : []).map((entry) => (
      typeof entry === 'string' ? entry : entry?.name || entry?.member || entry?.displayName || ''
    )),
    ...(Array.isArray(invitations) ? invitations : []).map((entry) => (
      typeof entry === 'string' ? entry : entry?.name || entry?.assignedName || ''
    )),
  ];
  return names.find((name) => sanitizeCapsuleName(name).toLocaleLowerCase() === key) || '';
}

/**
 * Claim a name for a role, e.g. 'Bidder' -> 'Bidder4820'.
 *
 * The role stays in the name because it is the useful thing to read on a seat
 * or in a roster; the suffix is what makes it unique. Six characters of prefix
 * plus four digits is exactly the ten the SDK keeps.
 */
export function reserveGuestName(role = 'Guest') {
  const prefix = sanitizeCapsuleName(role).slice(0, 6) || 'Guest';
  const known = new Set([...reserved, ...remembered()]);

  for (let attempt = 0; attempt < 60; attempt += 1) {
    const name = `${prefix}${Math.floor(1000 + Math.random() * 9000)}`;
    if (!known.has(name)) {
      reserved.add(name);
      remember(name);
      return name;
    }
  }

  // Every random suffix taken is implausible, but a caller still needs a name it
  // can join with — so fall back to something time-based rather than returning
  // a duplicate and reproducing the original bug.
  const fallback = `${prefix.slice(0, 4)}${String(Date.now()).slice(-6)}`;
  reserved.add(fallback);
  remember(fallback);
  return fallback;
}

/** Release a name once its participant has left, so it can be handed out again. */
export function releaseGuestName(name) {
  const value = sanitizeCapsuleName(name);
  if (value) reserved.delete(value);
}

/** True when this name has already been handed out in this browser. */
export function isGuestNameTaken(name) {
  const value = sanitizeCapsuleName(name);
  if (!value) return false;
  return reserved.has(value) || remembered().includes(value);
}

/**
 * A name the caller supplied, made safe and made unique.
 *
 * Used where a person may type their own name: what they typed is honoured when
 * it is free, and given a suffix when it is not, rather than being silently
 * rejected by the room after they have already pressed Join.
 */
export function ensureUniqueCapsuleName(preferred, role = 'Guest') {
  const value = sanitizeCapsuleName(preferred);
  if (!value) return reserveGuestName(role);
  if (!isGuestNameTaken(value)) {
    reserved.add(value);
    remember(value);
    return value;
  }
  const stem = value.slice(0, 6);
  return reserveGuestName(stem || role);
}

/**
 * Record a caller-supplied name and hand it back unchanged when it is free.
 *
 * Unlike `ensureUniqueCapsuleName`, this does not normalise the value it
 * returns — surfaces that let a person type their own name sanitise at the SDK
 * boundary, and rewriting it here would mean the name shown in the form and the
 * name sent to the room were normalised in two different places. Only a genuine
 * collision changes what the caller asked for.
 */
export function claimCapsuleName(preferred, role = 'Guest') {
  const value = sanitizeCapsuleName(preferred);
  if (!value) return reserveGuestName(role);
  if (!isGuestNameTaken(value)) {
    reserved.add(value);
    remember(value);
    return preferred;
  }
  return reserveGuestName(value.slice(0, 6) || role);
}
