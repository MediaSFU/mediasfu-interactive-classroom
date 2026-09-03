/* global globalThis */
import { getSolutionCapsuleStudioAuthorityHeaders } from './solutionCapsuleStudioAccess';
import {
  SOLUTION_CAPSULE_SDK_PLACEHOLDER,
  SOLUTION_CAPSULE_API_BASE,
} from './solutionCapsuleConfig';

export const SOLUTION_CAPSULE_ROOM_API_BASE = SOLUTION_CAPSULE_API_BASE;
export const CUSTOM_CAPSULE_SDK_PLACEHOLDER = SOLUTION_CAPSULE_SDK_PLACEHOLDER;

export const SOLUTION_CAPSULE_ROOM_PATHS = Object.freeze({
  context: '/v1/studio/solution-capsules/room-context',
  rooms: '/v1/solution-capsules/rooms',
  invitations: '/v1/solution-capsules/invitations',
  redeemInvitation: '/v1/solution-capsules/invitations/redeem',
  end: '/v1/solution-capsules/rooms/end',
});

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,4096}$/;
const ROOM_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/;
const PACK_PATTERN = /^[a-z][a-z0-9-]{1,63}$/;
const ASSIGNED_NAME_PATTERN = /^[A-Za-z0-9]+(?: [A-Za-z0-9]+)*$/;
const MAX_ASSIGNED_NAME = 24;
const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7e]{8,128}$/;
const BROADCAST_CONTROL_ROOM_PACK = 'broadcast-control-room';
const BROADCAST_INVITATION_ROLES = Object.freeze(['guest', 'viewer']);
const OUTCOMES = new Set(['no-room', 'rollback-confirmed', 'uncertain-create', 'uncertain-end', 'end-retry', 'pending']);
const PRIVATE_FAILURE = Symbol('solution-capsule-private-failure');
let fallbackIdempotencySequence = 0;

function browserOrigin() {
  return typeof window !== 'undefined' && window.location
    ? String(window.location.origin || '')
    : '';
}

/**
 * Mint one opaque request identity for a logical room mutation. The value is
 * intentionally independent of participant/display names: two people called
 * "Guest" still represent two different calls, while a transport retry for
 * one call must retain the same identity.
 */
export function createSolutionCapsuleIdempotencyKey(scope = 'request') {
  const safeScope = /^[a-z][a-z0-9-]{0,15}$/.test(String(scope)) ? String(scope) : 'request';
  const cryptoObject = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (cryptoObject && typeof cryptoObject.randomUUID === 'function') {
    return `capsule-${safeScope}-${cryptoObject.randomUUID()}`;
  }
  if (cryptoObject && typeof cryptoObject.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoObject.getRandomValues(bytes);
    return `capsule-${safeScope}-${Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')}`;
  }
  // Idempotency keys are correlation values, never authentication secrets. A
  // time + tab-local sequence + random suffix remains collision-resistant in
  // older browsers/test DOMs without blocking room creation solely because
  // Web Crypto is unavailable.
  fallbackIdempotencySequence = (fallbackIdempotencySequence + 1) % 0x7fffffff;
  const timestamp = Date.now().toString(36);
  const sequence = fallbackIdempotencySequence.toString(36).padStart(4, '0');
  const random = Math.random().toString(36).slice(2, 14).padEnd(12, '0');
  return `capsule-${safeScope}-${timestamp}-${sequence}-${random}`;
}

function clientError(message, code = 'ROOM_CLIENT_FAILED', statusCode = 0, responseData = null) {
  const error = new Error(message);
  error.code = /^[A-Za-z0-9_-]{1,64}$/.test(String(code)) ? String(code) : 'ROOM_CLIENT_FAILED';
  error.statusCode = Number.isInteger(statusCode) ? statusCode : 0;
  error.responseData = responseData;
  return error;
}

function exactKeys(value, allowed, required = allowed) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every((key) => allowed.includes(key))
    && required.every((key) => Object.prototype.hasOwnProperty.call(value, key)));
}

function safePayload(payload, action) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw clientError('Room options are invalid.', 'INVALID_ROOM_PAYLOAD', 400);
  const forbidden = new Set(['apikey', 'apiusername', 'password', 'credentials', 'proof', 'widgetkey', 'createcode', 'authorization']);
  const containsCredentialField = (value, depth = 0) => {
    if (!value || typeof value !== 'object') return false;
    if (depth > 8) return true;
    return Object.entries(value).some(([key, child]) => forbidden.has(key.toLowerCase().replace(/[-_.]/g, ''))
      || containsCredentialField(child, depth + 1));
  };
  let serialized;
  try { serialized = JSON.stringify(payload); } catch (_) { throw clientError('Room options are invalid.', 'INVALID_ROOM_PAYLOAD', 400); }
  if (serialized.length > 16384 || containsCredentialField(payload)) throw clientError('Room options are invalid.', 'INVALID_ROOM_PAYLOAD', 400);
  const next = { ...payload, action };
  if (next.roomName !== undefined && !ROOM_PATTERN.test(String(next.roomName))) throw clientError('Room name is invalid.', 'INVALID_ROOM', 400);
  return Object.freeze(next);
}

function validateAssignedName(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > MAX_ASSIGNED_NAME || !ASSIGNED_NAME_PATTERN.test(value)) {
    throw clientError('Assigned participant name is invalid.', 'INVALID_ASSIGNED_NAME', 400);
  }
  return value;
}

function validateInvitationRole(pack, value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (pack !== BROADCAST_CONTROL_ROOM_PACK || !BROADCAST_INVITATION_ROLES.includes(String(value))) {
    throw clientError('Invitation role is invalid.', 'INVALID_INVITATION_ROLE', 400);
  }
  return String(value);
}

function responseFailure(value) {
  const data = value?.data && typeof value.data === 'object' ? value.data : {};
  // Keep the non-enumerable server failure envelope when a caller projects an
  // already-normalized response a second time.  The create path relies on
  // this private-only channel to retain a bounded cleanup grant without ever
  // exposing it to the UI or serialized reports.
  const privateData = value?.[PRIVATE_FAILURE] && typeof value[PRIVATE_FAILURE] === 'object'
    ? value[PRIVATE_FAILURE]
    : data;
  const code = /^[A-Za-z0-9_-]{1,64}$/.test(String(data.code || '')) ? String(data.code) : 'ROOM_CLIENT_FAILED';
  const outcome = OUTCOMES.has(data.outcome) ? data.outcome : null;
  const result = {
    success: false,
    data: Object.freeze({
      code,
      message: outcome === 'uncertain-create' || outcome === 'uncertain-end'
        ? 'Room cleanup is not yet confirmed. Retry the room action.'
        : 'Room request was rejected.',
      ...(outcome ? { outcome, retryable: data.retryable === true || outcome === 'uncertain-create' || outcome === 'uncertain-end', roomAbsent: data.roomAbsent === true } : {}),
    }),
  };
  Object.defineProperty(result, PRIVATE_FAILURE, { value: privateData, enumerable: false });
  return Object.freeze(result);
}

function validateGrantResponse(value) {
  if (!exactKeys(value, ['grant', 'pack', 'origin', 'action', 'expiresAt'], ['grant', 'pack', 'origin', 'action', 'expiresAt'])
    || !TOKEN_PATTERN.test(String(value.grant || '')) || !PACK_PATTERN.test(String(value.pack || ''))
    || !['create', 'join', 'end'].includes(value.action) || !Number.isFinite(Date.parse(value.expiresAt || ''))) {
    throw clientError('Studio returned an invalid room grant.', 'INVALID_ROOM_GRANT', 502);
  }
  return Object.freeze({ ...value });
}

function validateRoomResponse(value, { create = false } = {}) {
  if (!value || value.success !== true || !value.data || typeof value.data !== 'object') return responseFailure(value);
  const allowed = create
    ? ['roomName', 'secret', 'link', 'expiresAt', 'endGrant']
    : ['roomName', 'secret', 'link', 'expiresAt'];
  if (!exactKeys(value.data, allowed, ['roomName', 'secret', 'link', 'expiresAt'])
    || !ROOM_PATTERN.test(String(value.data.roomName || ''))
    || typeof value.data.secret !== 'string' || value.data.secret.length < 1 || value.data.secret.length > 4096
    || typeof value.data.link !== 'string' || value.data.link.length < 1 || value.data.link.length > 4096
    || !Number.isFinite(Date.parse(value.data.expiresAt || ''))
    || (create && !TOKEN_PATTERN.test(String(value.data.endGrant || '')))) {
    throw clientError('Room service returned an invalid room response.', 'INVALID_ROOM_RESPONSE', 502);
  }
  return Object.freeze({ success: true, data: Object.freeze({ ...value.data }) });
}

function validateInviteResponse(value, pack, requestedRole) {
  if (value?.success !== true) return responseFailure(value);
  const data = value.data;
  // The API's `invite` is an opaque, single-use participant reference. Do not
  // return the server's bearer-bearing link or any host/end authority to the
  // UI; the route layer builds its own allowlisted link from `reference`.
  const broadcast = pack === BROADCAST_CONTROL_ROOM_PACK;
  const allowed = broadcast
    ? ['invite', 'link', 'pack', 'origin', 'action', 'expiresAt', 'role']
    : ['invite', 'link', 'pack', 'origin', 'action', 'expiresAt'];
  const required = broadcast
    ? ['invite', 'pack', 'origin', 'action', 'expiresAt', 'role']
    : ['invite', 'pack', 'origin', 'action', 'expiresAt'];
  if (!data || !exactKeys(data, allowed, required)
    || !TOKEN_PATTERN.test(String(data.invite || ''))
    || !PACK_PATTERN.test(String(data.pack || ''))
    || data.action !== 'join'
    || typeof data.origin !== 'string'
    || !Number.isFinite(Date.parse(data.expiresAt || ''))) {
    throw clientError('Studio returned an invalid participant invitation.', 'INVALID_INVITE_RESPONSE', 502);
  }
  if (data.origin !== browserOrigin()) throw clientError('Studio returned an invitation for a different origin.', 'INVITE_CONTEXT_MISMATCH', 403);
  if (data.pack !== pack) throw clientError('Studio returned an invitation for a different pack.', 'INVITE_CONTEXT_MISMATCH', 403);
  if (broadcast) {
    const expectedRole = requestedRole || 'guest';
    if (!BROADCAST_INVITATION_ROLES.includes(String(data.role)) || data.role !== expectedRole) {
      throw clientError('Studio returned an invitation for a different role.', 'INVITE_ROLE_MISMATCH', 403);
    }
  }
  return Object.freeze({
    success: true,
    data: Object.freeze({
      reference: String(data.invite),
      pack: String(data.pack),
      origin: String(data.origin),
      action: 'join',
      expiresAt: new Date(data.expiresAt).toISOString(),
      ...(broadcast ? { role: String(data.role) } : {}),
    }),
  });
}

async function requestRoomRoute(pathname, { method = 'POST', body, signal, authority = 'opaque', idempotencyKey, apiBase = SOLUTION_CAPSULE_ROOM_API_BASE, fetchImpl = fetch } = {}) {
  if (apiBase !== SOLUTION_CAPSULE_ROOM_API_BASE) return Object.freeze({ success: false, data: Object.freeze({ code: 'INVALID_API_BOUNDARY', message: 'Room requests are limited to the active MediaSFU boundary.' }) });
  let response;
  try {
    let authorityHeaders = null;
    if (authority === 'studio') authorityHeaders = getSolutionCapsuleStudioAuthorityHeaders();
    if (authority === 'studio-optional') {
      try {
        authorityHeaders = getSolutionCapsuleStudioAuthorityHeaders();
      } catch (error) {
        if (error?.code !== 'STUDIO_AUTHORITY_REQUIRED') throw error;
      }
    }
    const headers = {
      ...(authorityHeaders || {}),
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    };
    response = await fetchImpl(`${apiBase}${pathname}`, {
      method,
      credentials: authorityHeaders ? 'include' : 'omit',
      headers,
      body: JSON.stringify(body || {}),
      signal,
    });
  } catch (error) {
    if (error?.code === 'STUDIO_AUTHORITY_REQUIRED') throw error;
    throw clientError('Room service is temporarily unavailable.', 'ROOM_NETWORK_ERROR', 503);
  }
  if (!response || typeof response.json !== 'function') return responseFailure({ data: { code: 'ROOM_NETWORK_ERROR' } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.success === false) return responseFailure(data);
  return data;
}

export function createSolutionCapsuleRoomController({
  pack,
  apiBase = SOLUTION_CAPSULE_ROOM_API_BASE,
  fetchImpl = fetch,
  idempotencyKeyFactory = createSolutionCapsuleIdempotencyKey,
} = {}) {
  if (!PACK_PATTERN.test(String(pack || ''))) throw clientError('A bounded solution pack is required.', 'INVALID_PACK', 400);
  if (typeof idempotencyKeyFactory !== 'function') throw clientError('Request identity provider is invalid.', 'INVALID_IDEMPOTENCY_PROVIDER', 400);
  let hostGrant = '';
  let endGrant = '';
  let roomName = '';
  let cleared = false;
  let state = 'idle';
  let outcome = null;
  let cleanupGrant = '';
  let createPromise = null;
  let endPromise = null;
  let sdkRoomResponse = null;
  let terminalCreateFailure = null;
  let confirmedEndResponse = null;
  let expiresAt = '';
  let invitePromise = null;
  let invitePromiseIntent = '';
  let inviteResult = null;
  let inviteResultIntent = '';
  let createIdempotencyKey = '';
  let inviteIdempotencyKey = '';
  let inviteIdempotencyIntent = '';
  let inviteIdempotencySucceeded = false;

  const nextIdempotencyKey = (scope) => {
    const value = idempotencyKeyFactory(scope);
    if (!IDEMPOTENCY_KEY_PATTERN.test(String(value || ''))) {
      throw clientError('Request identity provider returned an invalid key.', 'INVALID_IDEMPOTENCY_KEY', 500);
    }
    return String(value);
  };

  const readGrant = async ({ action, signal }) => {
    const response = await requestRoomRoute(SOLUTION_CAPSULE_ROOM_PATHS.context, {
      signal,
      apiBase,
      fetchImpl,
      authority: 'studio-optional',
      body: { mode: 'guest', pack },
    });
    if (response?.success !== true) return responseFailure(response);
    const grant = validateGrantResponse(response.data);
    if (grant.pack !== pack || grant.action !== action || grant.origin !== browserOrigin()) {
      throw clientError('Studio returned a room grant for a different context.', 'ROOM_GRANT_CONTEXT_MISMATCH', 403);
    }
    expiresAt = grant.expiresAt;
    return grant;
  };

  const roomAdapter = async ({ payload, signal } = {}) => {
    if (cleared) return Object.freeze({ success: false, data: Object.freeze({ code: 'ROOM_CLIENT_CLEARED', message: 'Room client was cleared.' }) });
    const action = payload?.action === 'join' ? 'join' : payload?.action === 'create' ? 'create' : '';
    if (!action) return Object.freeze({ success: false, data: Object.freeze({ code: 'INVALID_ROOM_ACTION', message: 'Room action is invalid.' }) });
    if (action === 'create') {
      // Ending is a terminal lifecycle transition for this controller. A
      // late SDK callback (including StrictMode remounts or a pagehide race)
      // must never turn into a new context/create request. End retries belong
      // exclusively to endRoom(), which retains the same room-bound grant.
      if (state === 'ending' || state === 'ended') {
        return Object.freeze({ success: false, data: Object.freeze({ code: 'ROOM_CLIENT_ENDED', message: 'This room lifecycle is closed. Launch a new room explicitly.' }) });
      }
      if (state === 'uncertain-end') {
        return Object.freeze({ success: false, data: Object.freeze({ code: 'ROOM_END_UNCERTAIN', message: 'Room teardown is not confirmed. Retry end before launching another room.' }) });
      }
      if (createPromise) return createPromise;
      if (sdkRoomResponse) return sdkRoomResponse;
      if (state === 'uncertain-create' && terminalCreateFailure) return terminalCreateFailure;
      if (!createIdempotencyKey) createIdempotencyKey = nextIdempotencyKey('room');
      createPromise = (async () => {
        const grant = await readGrant({ action: 'create', signal });
        if (grant?.success === false) return grant;
        hostGrant = grant.grant;
        state = 'creating';
        let response;
        try {
          response = await requestRoomRoute(SOLUTION_CAPSULE_ROOM_PATHS.rooms, {
            signal,
            apiBase,
            fetchImpl,
            authority: 'opaque',
            idempotencyKey: createIdempotencyKey,
            body: { grant: hostGrant, pack, payload: safePayload(payload, 'create') },
          });
        } finally {
          hostGrant = '';
        }
        if (response?.success !== true) {
          const failure = responseFailure(response);
          outcome = failure.data.outcome || null;
          const privateFailure = response[PRIVATE_FAILURE] || {};
          cleanupGrant = TOKEN_PATTERN.test(String(privateFailure.cleanupGrant || '')) ? privateFailure.cleanupGrant : '';
          state = outcome === 'uncertain-create' ? 'uncertain-create' : 'ready';
          terminalCreateFailure = outcome === 'uncertain-create' ? failure : null;
          return failure;
        }
        const room = validateRoomResponse(response, { create: true });
        roomName = room.data.roomName;
        endGrant = room.data.endGrant;
        expiresAt = new Date(Math.min(Date.parse(expiresAt), Date.parse(room.data.expiresAt))).toISOString();
        state = 'ready';
        outcome = null;
        sdkRoomResponse = Object.freeze({ success: true, data: Object.freeze({ roomName: room.data.roomName, secret: room.data.secret, link: room.data.link, expiresAt: room.data.expiresAt }) });
        return sdkRoomResponse;
      })().finally(() => { createPromise = null; });
      return createPromise;
    }
    const joinPayload = { ...(payload || {}) };
    delete joinPayload.invite;
    safePayload(joinPayload, 'join');
    return responseFailure({ data: { code: 'SAFE_INVITATION_HANDOFF_UNAVAILABLE' } });
  };

  /**
   * `fresh: true` asks the server for a *new* reference instead of replaying the
   * first one.
   *
   * The memo below exists to absorb accidental repeats — a StrictMode double
   * mount, a double-clicked button — where two invites for one intent would
   * strand a reference nobody holds. But it also made a deliberate second invite
   * impossible: an auctioneer seating three bidders got the same URL three
   * times, so the second and third invitee were racing for one seat while the UI
   * claimed each link worked once. Callers that mean it opt out.
   */
  const createInvite = async ({ signal, assignedName, role, fresh = false } = {}) => {
    if (cleared) return responseFailure({ data: { code: 'ROOM_CLIENT_CLEARED' } });
    if (!endGrant) return responseFailure({ data: { code: 'ROOM_NOT_READY' } });
    const safeAssignedName = assignedName === undefined ? undefined : validateAssignedName(assignedName);
    const safeRole = validateInvitationRole(pack, role);
    const inviteIntent = `${safeRole || ''}\u0000${safeAssignedName || ''}`;
    if (inviteResult && !fresh && inviteResultIntent === inviteIntent) return inviteResult;
    // An in-flight request is still shared even when `fresh` is set: that is the
    // double-click case, and it is one intent, not two.
    if (invitePromise) {
      if (invitePromiseIntent === inviteIntent) return invitePromise;
      return responseFailure({ data: { code: 'INVITE_REQUEST_PENDING' } });
    }
    // A successful `fresh` request starts a new logical invitation and gets a
    // new key. A failed request keeps the current key so a user retry cannot
    // accidentally mint a second one after an ambiguous network response.
    if (!inviteIdempotencyKey
      || inviteIdempotencyIntent !== inviteIntent
      || (fresh && inviteIdempotencySucceeded)) {
      inviteIdempotencyKey = nextIdempotencyKey('invite');
      inviteIdempotencyIntent = inviteIntent;
      inviteIdempotencySucceeded = false;
    }
    invitePromiseIntent = inviteIntent;
    invitePromise = (async () => {
      const response = await requestRoomRoute(SOLUTION_CAPSULE_ROOM_PATHS.invitations, {
        signal,
        apiBase,
        fetchImpl,
        authority: 'opaque',
        idempotencyKey: inviteIdempotencyKey,
        body: {
          grant: endGrant,
          pack,
          ...(safeAssignedName ? { assignedName: safeAssignedName } : {}),
          ...(safeRole ? { role: safeRole } : {}),
        },
      });
      const result = validateInviteResponse(response, pack, safeRole);
      if (result?.success === true) {
        inviteResult = result;
        inviteResultIntent = inviteIntent;
        inviteIdempotencySucceeded = true;
      }
      return result;
    })().finally(() => { invitePromise = null; invitePromiseIntent = ''; });
    return invitePromise;
  };

  const endRoom = ({ signal } = {}) => {
    if (endPromise) return endPromise;
    if (confirmedEndResponse) return Promise.resolve(confirmedEndResponse);
    if (cleared) return Promise.resolve(responseFailure({ data: { code: 'ROOM_CLIENT_CLEARED' } }));
    const lifecycleGrant = endGrant || cleanupGrant;
    if (!lifecycleGrant) return Promise.resolve(responseFailure({ data: { code: 'ROOM_NOT_READY' } }));
    endPromise = (async () => {
      state = 'ending';
      const response = await requestRoomRoute(SOLUTION_CAPSULE_ROOM_PATHS.end, { signal, apiBase, fetchImpl, authority: 'opaque', body: { grant: lifecycleGrant, pack } });
      if (response?.success !== true) {
        const failure = responseFailure(response);
        outcome = failure.data.outcome || 'uncertain-end';
        const privateFailure = response[PRIVATE_FAILURE] || {};
        if (TOKEN_PATTERN.test(String(privateFailure.cleanupGrant || ''))) cleanupGrant = privateFailure.cleanupGrant;
        state = 'uncertain-end';
        return failure;
      }
      if (!response.data || !exactKeys(response.data, ['outcome', 'alreadyApplied', 'residue'], ['outcome', 'alreadyApplied', 'residue']) || response.data.outcome !== 'ended' || response.data.residue !== 'clear' || typeof response.data.alreadyApplied !== 'boolean') {
        state = 'uncertain-end';
        return Object.freeze({ success: false, data: Object.freeze({ code: 'INVALID_END_RESPONSE', outcome: 'uncertain-end', retryable: true, roomAbsent: false, message: 'Room cleanup is not yet confirmed. Retry the room action.' }) });
      }
      state = 'ended';
      outcome = 'ended';
      confirmedEndResponse = Object.freeze({ success: true, data: Object.freeze({ ...response.data }) });
      return confirmedEndResponse;
    })().finally(() => { endPromise = null; });
    return endPromise;
  };

  const clear = () => {
    if (state !== 'ended' && (endGrant || cleanupGrant || roomName)) return false;
    return releaseLocalAuthority();
  };

  const releaseLocalAuthority = () => {
    hostGrant = '';
    endGrant = '';
    roomName = '';
    cleanupGrant = '';
    sdkRoomResponse = null;
    terminalCreateFailure = null;
    inviteResult = null;
    inviteResultIntent = '';
    invitePromiseIntent = '';
    createIdempotencyKey = '';
    inviteIdempotencyKey = '';
    inviteIdempotencyIntent = '';
    inviteIdempotencySucceeded = false;
    confirmedEndResponse = null;
    expiresAt = '';
    cleared = true;
    state = 'cleared';
    return true;
  };

  /**
   * Finalize a transient showcase only after MediaSFU's SDK confirmExit has
   * resolved. The SDK exit is the live-room authority. The managed `/end`
   * request is still attempted so the short-lived route record can be retired
   * promptly, but a missing/unavailable route must not trap an already-ended
   * showcase in the UI. In that case all browser-held room authority is
   * discarded and expiry remains the server-side cleanup backstop.
   */
  const finalizeAfterSdkExit = async ({ signal } = {}) => {
    let response = null;
    try {
      response = await endRoom({ signal });
    } catch (_) {
      // SDK exit already succeeded. The hard-end route is best-effort here.
    }
    if (response?.success === true
      && response?.data?.outcome === 'ended'
      && response?.data?.residue === 'clear') {
      if (clear() !== true) throw clientError('Room lifecycle authority could not be cleared after confirmation.', 'ROOM_CLEAR_FAILED', 500);
      return response;
    }
    outcome = 'sdk-ended';
    state = 'ended';
    releaseLocalAuthority();
    return Object.freeze({
      success: true,
      data: Object.freeze({
        outcome: 'sdk-ended',
        alreadyApplied: true,
        residue: 'local-authority-cleared',
      }),
    });
  };

  const getState = () => Object.freeze({ state, outcome, hasRoom: Boolean(roomName), expiresAt: expiresAt || null, retryable: ['uncertain-create', 'uncertain-end', 'end-retry'].includes(outcome), sharing: 'unavailable', cleared });

  /**
   * A room-scoped `Authorization` value for MediaSFU's external-media API.
   *
   * The alternative is `apiUserName:apiKey`, which authorizes the whole account
   * and would have to be shipped to the browser to start HLS from here. The
   * room secret is already in the browser by necessity — the SDK cannot reach
   * the media server without it — so handing it to a same-page caller leaks
   * nothing new, while the account key never exists client-side at all.
   *
   * Empty once the room is gone, so a stale caller cannot keep using it.
   */
  const getMediaAuthorization = () => {
    const secret = sdkRoomResponse?.data?.secret || '';
    if (!roomName || !secret || state === 'ended' || cleared) return '';
    return `MediaSFU-Room ${roomName}:${secret}`;
  };

  return Object.freeze({ roomAdapter, createInvite, endRoom, finalizeAfterSdkExit, clear, getState, getMediaAuthorization });
}

/**
 * Shared showcase finalizer. Older injected room clients keep their strict
 * teardown behavior; the first-party controller uses SDK-authoritative,
 * best-effort managed cleanup.
 */
export async function finalizeSolutionCapsuleRoomAfterSdkExit(controller, { signal } = {}) {
  if (typeof controller?.finalizeAfterSdkExit === 'function') {
    const result = await controller.finalizeAfterSdkExit({ signal });
    if (result?.success !== true) throw clientError('Room lifecycle could not be finalized after SDK exit.', 'ROOM_FINALIZE_FAILED', 500);
    return result.data;
  }
  const result = await controller?.endRoom?.({ signal });
  if (result?.success !== true || result?.data?.outcome !== 'ended' || result?.data?.residue !== 'clear') {
    throw clientError('Room teardown is not yet confirmed; retry before leaving.', 'ROOM_END_UNCONFIRMED', 503);
  }
  if (controller?.clear?.() !== true) throw clientError('Room lifecycle authority could not be cleared after confirmation.', 'ROOM_CLEAR_FAILED', 500);
  return result.data;
}

export { validateAssignedName, validateGrantResponse, validateInviteResponse, validateRoomResponse };
