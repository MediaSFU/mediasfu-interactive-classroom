/**
 * Shared browser-visible handoff for custom Solution Capsule rooms.
 *
 * The URL carries only an allowlisted pack id, a single-use opaque participant
 * reference, and optional closed-set presentation hints. Room names, SDK
 * secrets, grants, widget keys, and profile credentials never belong here.
 */

export const SOLUTION_CAPSULE_LIVE_PATH = '/';
export const SOLUTION_CAPSULE_PARTICIPANT_PACKS = Object.freeze([
  'familiar-chat-call',
  'live-auction',
  'broadcast-control-room',
  'interactive-classroom',
  'hybrid-stage-audience',
]);

const PACK_PATTERN = /^[a-z][a-z0-9-]{1,63}$/;
const REFERENCE_PATTERN = /^[A-Za-z0-9_-]{32,4096}$/;
/**
 * `as` carries what the invitation is *for*.
 *
 * Without it every invitation was the same thing — somebody coming on camera —
 * so a room that wanted watchers had no way to invite one. It is a closed set,
 * validated like every other value here, and it never carries a capability:
 * being named a viewer grants nothing, it only says what the page should offer.
 */
export const SOLUTION_CAPSULE_PARTICIPANT_ROLES = Object.freeze(['guest', 'viewer']);
export const SOLUTION_CAPSULE_CLASSROOM_MODES = Object.freeze(['headless', 'bridge', 'returned-ui']);
export const SOLUTION_CAPSULE_PARTICIPANT_QUERY_KEYS = Object.freeze(['pack', 'reference', 'as', 'mode']);
const PARTICIPANT_PACK_SET = new Set(SOLUTION_CAPSULE_PARTICIPANT_PACKS);
const ALLOWED_QUERY_KEYS = new Set(SOLUTION_CAPSULE_PARTICIPANT_QUERY_KEYS);
const SENSITIVE_KEY_PATTERN = /(?:token|secret|grant|credential|password|api[-_]?key|widget|authorization|room)/i;

function invalidLink(message = 'The participant link is invalid.') {
  const error = new Error(message);
  error.code = 'INVALID_PARTICIPANT_LINK';
  return error;
}

function validateValues({ pack, reference, as, mode } = {}) {
  if (!PACK_PATTERN.test(String(pack || '')) || !PARTICIPANT_PACK_SET.has(String(pack))) throw invalidLink();
  if (!REFERENCE_PATTERN.test(String(reference || ''))) throw invalidLink();
  // Absent means guest, which is what every existing link is.
  const role = as === undefined || as === '' ? 'guest' : String(as);
  if (!SOLUTION_CAPSULE_PARTICIPANT_ROLES.includes(role)) throw invalidLink();
  const values = { pack: String(pack), reference: String(reference), as: role };
  if (mode !== undefined && mode !== '') {
    if (values.pack !== 'interactive-classroom'
      || !SOLUTION_CAPSULE_CLASSROOM_MODES.includes(String(mode))) throw invalidLink();
    values.mode = String(mode);
  }
  return Object.freeze(values);
}

function normalizeOrigin(origin) {
  const value = String(origin || (typeof window !== 'undefined' ? window.location.origin : '') || '');
  if (!value) throw invalidLink('A browser origin is required to build a participant link.');
  let parsed;
  try { parsed = new URL(value); } catch (_) { throw invalidLink(); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password
    || parsed.search || parsed.hash || (parsed.pathname && parsed.pathname !== '/')) throw invalidLink();
  return parsed.origin;
}

export function buildSolutionCapsuleParticipantLink({ pack, reference, origin, as, mode } = {}) {
  const values = validateValues({ pack, reference, as, mode });
  const base = `${normalizeOrigin(origin)}${SOLUTION_CAPSULE_LIVE_PATH}?pack=${encodeURIComponent(values.pack)}&reference=${encodeURIComponent(values.reference)}`;
  // Only written when it says something: a guest link keeps the shape it has
  // always had, so existing links and their tests are untouched.
  const rolePart = values.as === 'guest' ? '' : `&as=${encodeURIComponent(values.as)}`;
  const modePart = values.mode ? `&mode=${encodeURIComponent(values.mode)}` : '';
  return `${base}${rolePart}${modePart}`;
}

function decodePart(value) {
  if (!value || value.includes('#')) throw invalidLink();
  try {
    const decoded = decodeURIComponent(value);
    if (!decoded || decoded.includes('&') || decoded.includes('=')) throw invalidLink();
    return decoded;
  } catch (_) { throw invalidLink(); }
}

export function parseSolutionCapsuleParticipantSearch(search = '') {
  const value = String(search || '');
  if (!value.startsWith('?') || value.length < 2 || value.includes('#')) throw invalidLink();
  const parsed = {};
  for (const entry of value.slice(1).split('&')) {
    const separator = entry.indexOf('=');
    if (separator <= 0 || separator !== entry.lastIndexOf('=')) throw invalidLink();
    const rawKey = entry.slice(0, separator);
    const key = decodePart(rawKey);
    if (rawKey !== key || !ALLOWED_QUERY_KEYS.has(key) || SENSITIVE_KEY_PATTERN.test(key)
      || Object.prototype.hasOwnProperty.call(parsed, key)) throw invalidLink();
    parsed[key] = decodePart(entry.slice(separator + 1));
  }
  return validateValues(parsed);
}

export function parseSolutionCapsuleParticipantLink(value) {
  let parsed;
  try { parsed = new URL(String(value)); } catch (_) { throw invalidLink(); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password
    || (parsed.pathname !== SOLUTION_CAPSULE_LIVE_PATH && parsed.pathname !== '') || parsed.hash) throw invalidLink();
  return parseSolutionCapsuleParticipantSearch(parsed.search);
}

export { PACK_PATTERN, REFERENCE_PATTERN, validateValues };
