/**
 * Accountless participant handoff for custom Solution Capsule screens.
 *
 * This module intentionally has no route, widget, Studio-authority, or
 * browser-storage dependency. A route adapter injects the bounded public
 * reference and pack; the reference is exchanged once for a short-lived join
 * grant, which remains in this closure and is only sent to the dedicated
 * participant join proxy. The returned adapter is suitable for
 * `CapsuleHeadlessRoom` (`returnUI={false}`).
 */

import {
  SOLUTION_CAPSULE_SDK_PLACEHOLDER,
  SOLUTION_CAPSULE_API_BASE,
} from './solutionCapsuleConfig';

export const CUSTOM_CAPSULE_SDK_PLACEHOLDER = SOLUTION_CAPSULE_SDK_PLACEHOLDER;
export const SOLUTION_CAPSULE_ROOM_API_BASE = SOLUTION_CAPSULE_API_BASE;

export const SOLUTION_CAPSULE_PARTICIPANT_PATHS = Object.freeze({
  redeem: '/v1/solution-capsules/invitations/redeem',
  join: '/v1/solution-capsules/rooms/join',
});

// Keep this aligned with the backend's opaque reference/grant boundary. The
// value is never interpolated into an error, DOM attribute, URL, or log.
const OPAQUE_REFERENCE_PATTERN = /^[A-Za-z0-9_-]{32,4096}$/;
const PACK_PATTERN = /^[a-z][a-z0-9-]{1,63}$/;
const ROOM_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,4096}$/;
const ASSIGNED_NAME_PATTERN = /^[A-Za-z0-9]+(?: [A-Za-z0-9]+)*$/;
const MAX_ASSIGNED_NAME = 24;
const BROADCAST_CONTROL_ROOM_PACK = 'broadcast-control-room';
const BROADCAST_INVITATION_ROLES = Object.freeze(['guest', 'viewer']);
const MAX_PAYLOAD_BYTES = 16384;

function createJoinIdempotencyKey() {
  if (typeof globalThis?.crypto?.randomUUID === 'function') {
    return `classroom-join-${globalThis.crypto.randomUUID()}`;
  }
  return `classroom-join-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

const PRIVATE_PAYLOAD_FIELDS = new Set([
  'authorization',
  'apikey',
  'apiusername',
  'createcode',
  'credentials',
  'grant',
  'invite',
  'password',
  'proof',
  'reference',
  'secret',
  'token',
  'widgetkey',
]);

const JOIN_PAYLOAD_FIELDS = new Set([
  'action',
  'meetingID',
  'roomName',
  'userName',
  'duration',
  'capacity',
  'eventType',
  'secureCode',
  'member',
  'sourceMemberID',
  'recordOnly',
  'supportTranslation',
  'enableAiNotes',
  'aiNotesOnly',
  'aiNoteTakerConfig',
  'translationConfigNickName',
]);

function participantError(code = 'PARTICIPANT_HANDOFF_FAILED', statusCode = 0) {
  // Do not include server messages or input values: a public reference must
  // not become recoverable from an error boundary, browser report, or test
  // snapshot.
  const error = new Error('Participant room handoff failed.');
  error.code = /^[A-Za-z0-9_-]{1,64}$/.test(String(code)) ? String(code) : 'PARTICIPANT_HANDOFF_FAILED';
  error.statusCode = Number.isInteger(statusCode) ? statusCode : 0;
  return error;
}

function validateAssignedName(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > MAX_ASSIGNED_NAME || !ASSIGNED_NAME_PATTERN.test(value)) {
    throw participantError('INVALID_PARTICIPANT_REDEEM_RESPONSE', 502);
  }
  return value;
}

function publicFailure(code = 'PARTICIPANT_HANDOFF_FAILED', statusCode = 0) {
  const failure = {
    success: false,
    data: Object.freeze({
      code: /^[A-Za-z0-9_-]{1,64}$/.test(String(code)) ? String(code) : 'PARTICIPANT_HANDOFF_FAILED',
      message: 'Participant room handoff failed.',
    }),
  };
  Object.defineProperty(failure, 'statusCode', { value: Number.isInteger(statusCode) ? statusCode : 0, enumerable: false });
  return Object.freeze(failure);
}

function exactKeys(value, allowed, required = allowed) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every((key) => allowed.includes(key))
    && required.every((key) => Object.prototype.hasOwnProperty.call(value, key)));
}

function normalizeRouteContext(routeContext) {
  if (!exactKeys(routeContext, ['reference', 'pack', 'as'], ['reference', 'pack'])
    || !OPAQUE_REFERENCE_PATTERN.test(String(routeContext.reference || ''))
    || !PACK_PATTERN.test(String(routeContext.pack || ''))) {
    throw participantError('INVALID_PARTICIPANT_CONTEXT', 400);
  }
  const broadcast = routeContext.pack === BROADCAST_CONTROL_ROOM_PACK;
  if (routeContext.as !== undefined && (
    (broadcast && !BROADCAST_INVITATION_ROLES.includes(String(routeContext.as)))
    || (!broadcast && String(routeContext.as) !== 'guest')
  )) {
    throw participantError('INVALID_PARTICIPANT_CONTEXT', 400);
  }
  const expectedRole = broadcast ? String(routeContext.as || 'guest') : null;
  return Object.freeze({
    reference: String(routeContext.reference),
    pack: String(routeContext.pack),
    ...(expectedRole ? { expectedRole } : {}),
  });
}

function normalizePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw participantError('INVALID_PARTICIPANT_PAYLOAD', 400);
  }
  const keys = Object.keys(payload);
  if (keys.some((key) => !JOIN_PAYLOAD_FIELDS.has(key))) {
    throw participantError('INVALID_PARTICIPANT_PAYLOAD', 400);
  }
  const containsPrivateField = (value, depth = 0) => {
    if (!value || typeof value !== 'object') return false;
    if (depth > 8) return true;
    return Object.entries(value).some(([key, child]) => (
      PRIVATE_PAYLOAD_FIELDS.has(key.toLowerCase().replace(/[-_.]/g, ''))
      || containsPrivateField(child, depth + 1)
    ));
  };
  if (containsPrivateField(payload)) throw participantError('INVALID_PARTICIPANT_PAYLOAD', 400);
  let serialized;
  try { serialized = JSON.stringify(payload); } catch (_) { throw participantError('INVALID_PARTICIPANT_PAYLOAD', 400); }
  if (serialized.length > MAX_PAYLOAD_BYTES) throw participantError('INVALID_PARTICIPANT_PAYLOAD', 400);
  const next = { ...payload, action: 'join' };
  if (next.roomName !== undefined && !ROOM_PATTERN.test(String(next.roomName))) {
    throw participantError('INVALID_PARTICIPANT_PAYLOAD', 400);
  }
  for (const field of ['meetingID', 'userName', 'eventType', 'secureCode', 'member', 'sourceMemberID']) {
    if (next[field] !== undefined && (typeof next[field] !== 'string' || next[field].length < 1 || next[field].length > 512)) {
      throw participantError('INVALID_PARTICIPANT_PAYLOAD', 400);
    }
  }
  for (const field of ['duration', 'capacity']) {
    if (next[field] !== undefined && (!Number.isInteger(next[field]) || next[field] < 1 || next[field] > 86400)) {
      throw participantError('INVALID_PARTICIPANT_PAYLOAD', 400);
    }
  }
  return Object.freeze(next);
}

function validateRedeemData(value, pack, expectedRole = null) {
  const broadcast = pack === BROADCAST_CONTROL_ROOM_PACK;
  const allowed = broadcast
    ? ['grant', 'pack', 'origin', 'action', 'roomName', 'expiresAt', 'assignedName', 'role']
    : ['grant', 'pack', 'origin', 'action', 'roomName', 'expiresAt', 'assignedName'];
  const required = broadcast
    ? ['grant', 'pack', 'origin', 'action', 'roomName', 'expiresAt', 'role']
    : ['grant', 'pack', 'origin', 'action', 'roomName', 'expiresAt'];
  if (!exactKeys(value, allowed, required)
    || !TOKEN_PATTERN.test(String(value.grant || ''))
    || value.pack !== pack
    || value.action !== 'join'
    || !ROOM_PATTERN.test(String(value.roomName || ''))
    || typeof value.origin !== 'string'
    || !Number.isFinite(Date.parse(value.expiresAt || ''))) {
    throw participantError('INVALID_PARTICIPANT_REDEEM_RESPONSE', 502);
  }
  const trustedRole = broadcast ? String(value.role || '') : null;
  if (broadcast && (!BROADCAST_INVITATION_ROLES.includes(trustedRole) || trustedRole !== expectedRole)) {
    throw participantError('PARTICIPANT_ROLE_MISMATCH', 403);
  }
  const assignedName = Object.prototype.hasOwnProperty.call(value, 'assignedName')
    ? validateAssignedName(value.assignedName)
    : undefined;
  return Object.freeze({
    grant: String(value.grant),
    pack: String(value.pack),
    roomName: String(value.roomName),
    expiresAt: new Date(value.expiresAt).toISOString(),
    ...(assignedName ? { assignedName } : {}),
    ...(trustedRole ? { role: trustedRole } : {}),
  });
}

function validateJoinResponse(value) {
  if (!value || value.success !== true || !value.data || typeof value.data !== 'object' || Array.isArray(value.data)) {
    return publicFailure('PARTICIPANT_JOIN_REJECTED', value?.statusCode || 0);
  }
  if (!exactKeys(value.data, ['roomName', 'secret', 'link', 'expiresAt'])
    || !ROOM_PATTERN.test(String(value.data.roomName || ''))
    || typeof value.data.secret !== 'string' || value.data.secret.length < 1 || value.data.secret.length > 4096
    || typeof value.data.link !== 'string' || value.data.link.length < 1 || value.data.link.length > 4096
    || !Number.isFinite(Date.parse(value.data.expiresAt || ''))) {
    throw participantError('INVALID_PARTICIPANT_JOIN_RESPONSE', 502);
  }
  return Object.freeze({
    success: true,
    data: Object.freeze({
      roomName: String(value.data.roomName),
      secret: String(value.data.secret),
      link: String(value.data.link),
      expiresAt: new Date(value.data.expiresAt).toISOString(),
    }),
  });
}

async function postParticipantRoute(pathname, { body, signal, apiBase, fetchImpl, idempotencyKey }) {
  let response;
  try {
    response = await fetchImpl(`${apiBase}${pathname}`, {
      method: 'POST',
      // Accountless invitations must not depend on or forward a Studio login;
      // this request intentionally carries only its JSON content type.
      credentials: 'omit',
      headers: {
        'Content-Type': 'application/json',
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (_) {
    throw participantError('PARTICIPANT_NETWORK_ERROR', 503);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.success === false) {
    throw participantError(pathname === SOLUTION_CAPSULE_PARTICIPANT_PATHS.redeem
      ? 'PARTICIPANT_REDEEM_REJECTED'
      : 'PARTICIPANT_JOIN_REJECTED', response.status);
  }
  return data;
}

/**
 * Build an accountless participant handoff for a custom UI.
 *
 * `routeContext` must be injected by the route layer as exactly
 * `{ reference, pack }`; this function never reads a URL or browser storage.
 * The returned `joinMediaSFURoom` is the only network adapter a
 * `CapsuleHeadlessRoom` participant should receive.
 */
export function createSolutionCapsuleParticipantHandoff({
  routeContext,
  apiBase = SOLUTION_CAPSULE_ROOM_API_BASE,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  onHistoryClean,
} = {}) {
  const context = normalizeRouteContext(routeContext);
  if (apiBase !== SOLUTION_CAPSULE_ROOM_API_BASE || typeof fetchImpl !== 'function') {
    throw participantError(apiBase !== SOLUTION_CAPSULE_ROOM_API_BASE ? 'INVALID_API_BOUNDARY' : 'PARTICIPANT_FETCH_UNAVAILABLE', 503);
  }

  let joinGrant = '';
  let redeemedSecret = '';
  let redeemedRoomName = '';
  let redeemedExpiresAt = '';
  let assignedName = '';
  let participantRole = '';
  let redemptionPromise = null;
  let joinPromise = null;
  let joinResult = null;
  const joinIdempotencyKey = createJoinIdempotencyKey();
  let redemptionResult = null;
  let redemptionCompleted = false;
  let disposed = false;

  const redeem = ({ signal } = {}) => {
    if (disposed) return Promise.resolve(publicFailure('PARTICIPANT_HANDOFF_DISPOSED'));
    if (redemptionResult) return Promise.resolve(redemptionResult);
    if (redemptionPromise) return redemptionPromise;
    redemptionPromise = (async () => {
      try {
        const response = await postParticipantRoute(SOLUTION_CAPSULE_PARTICIPANT_PATHS.redeem, {
          // Keep the reference in this request body only. It is never returned
          // from this controller or copied into a public result.
          body: {
            reference: context.reference,
            pack: context.pack,
            ...(context.expectedRole ? { role: context.expectedRole } : {}),
          },
          signal,
          apiBase,
          fetchImpl,
        });
        const data = validateRedeemData(response?.data, context.pack, context.expectedRole || null);
        if (disposed) return publicFailure('PARTICIPANT_HANDOFF_DISPOSED');
        joinGrant = data.grant;
        redeemedRoomName = data.roomName;
        redeemedExpiresAt = data.expiresAt;
        assignedName = data.assignedName || '';
        participantRole = data.role || '';
        redemptionCompleted = true;
        redemptionResult = Object.freeze({
          success: true,
          data: Object.freeze({
            roomName: redeemedRoomName,
            expiresAt: redeemedExpiresAt,
            action: 'join',
            ...(assignedName ? { assignedName } : {}),
            ...(participantRole ? { role: participantRole } : {}),
          }),
        });
        // History cleanup is supplied by the route integration and receives no
        // token or response data. A UI cleanup callback cannot invalidate a
        // successful redemption, so callback failures are deliberately ignored.
        try { onHistoryClean?.(); } catch (_) { /* keep the room handoff valid */ }
        return redemptionResult;
      } catch (error) {
        if (error?.success === false) return error;
        return publicFailure(error?.code || 'PARTICIPANT_REDEEM_REJECTED', error?.statusCode || 0);
      }
    })().finally(() => { redemptionPromise = null; });
    return redemptionPromise;
  };

  const joinMediaSFURoom = ({ payload, signal } = {}) => {
    if (disposed) return Promise.resolve(publicFailure('PARTICIPANT_HANDOFF_DISPOSED'));
    if (!joinGrant) return Promise.resolve(publicFailure('PARTICIPANT_REDEMPTION_REQUIRED'));
    // React StrictMode and SDK remounts may ask the adapter for the same join
    // more than once. The server grant is deliberately single-use, so replay
    // the validated first result instead of spending the grant again and
    // leaving a misleading 400 in an otherwise successful participant tab.
    if (joinResult) return Promise.resolve(joinResult);
    if (joinPromise) return joinPromise;
    joinPromise = (async () => {
      try {
        const safePayload = normalizePayload(payload || {});
        if (assignedName && safePayload.userName !== assignedName) {
          return publicFailure('PARTICIPANT_ASSIGNED_NAME_MISMATCH');
        }
        const response = await postParticipantRoute(SOLUTION_CAPSULE_PARTICIPANT_PATHS.join, {
          body: { grant: joinGrant, pack: context.pack, payload: safePayload },
          signal,
          apiBase,
          fetchImpl,
          idempotencyKey: joinIdempotencyKey,
        });
        const joined = validateJoinResponse(response);
        // The room secret arrives *here*, not at redemption: validateRedeemData
        // allowlists its keys exactly and `secret` is not among them. Capturing
        // it at redeem left this permanently empty, so a member could never
        // authorise an egress of themselves — the code declined in silence, with
        // no error and no request to see.
        if (joined && joined.success === true && joined.data && joined.data.secret) {
          joinResult = joined;
          redeemedSecret = String(joined.data.secret);
          if (joined.data.roomName) redeemedRoomName = String(joined.data.roomName);
        }
        return joined;
      } catch (error) {
        if (error?.success === false) return error;
        return publicFailure(error?.code || 'PARTICIPANT_JOIN_REJECTED', error?.statusCode || 0);
      }
    })().finally(() => { joinPromise = null; });
    return joinPromise;
  };

  // Explicitly accept only the SDK's semantic leave callback. A participant
  // can leave its SDK session but cannot terminate the host-owned room here.
  const participantExit = async (sdkLeave) => {
    if (typeof sdkLeave !== 'function') return publicFailure('PARTICIPANT_LEAVE_UNAVAILABLE');
    try {
      const result = await sdkLeave();
      return Object.freeze({ ok: result?.ok !== false });
    } catch (_) {
      return publicFailure('PARTICIPANT_LEAVE_FAILED');
    }
  };

  const getState = () => Object.freeze({
    state: disposed ? 'disposed' : redemptionResult ? 'redeemed' : redemptionPromise ? 'redeeming' : 'idle',
    pack: context.pack,
    roomName: redeemedRoomName || null,
    expiresAt: redeemedExpiresAt || null,
    joinReady: Boolean(joinGrant),
    referenceConsumed: redemptionCompleted,
    ...(participantRole ? { role: participantRole } : {}),
  });

  const dispose = () => {
    disposed = true;
    joinGrant = '';
    redeemedSecret = '';
    redeemedRoomName = '';
    redeemedExpiresAt = '';
    assignedName = '';
    participantRole = '';
    joinResult = null;
    redemptionResult = null;
  };

  /**
   * This member's own room credential, for media operations they are entitled
   * to perform on their own behalf — starting an HLS egress of themselves,
   * most of all.
   *
   * Why a member needs this at all: HLS is *produced*, not derived. A bidder
   * publishing over WebRTC has no playlist anywhere until an encoder is started
   * for them, so a watch-only viewer has nothing to fetch however hard they
   * ask. Somebody holding a room credential has to start it, and the person
   * best placed to know their own media just went live is the member
   * themselves — not the host's browser, which only runs while that tab is
   * awake.
   *
   * The same reasoning as the host-side accessor applies to the secret: it is
   * already in this browser by necessity, because the SDK cannot reach the
   * media server without it. Handing a same-page caller an Authorization header
   * built from it leaks nothing new, and the raw secret still never becomes a
   * page value. Empty once the handoff is gone, so a stale caller cannot keep
   * using it.
   */
  const getMediaAuthorization = () => {
    if (disposed || !redeemedRoomName || !redeemedSecret) return '';
    return `MediaSFU-Room ${redeemedRoomName}:${redeemedSecret}`;
  };

  return Object.freeze({
    redeem,
    joinMediaSFURoom,
    participantExit,
    getState,
    getMediaAuthorization,
    dispose,
    sdkCredentials: CUSTOM_CAPSULE_SDK_PLACEHOLDER,
    joinPath: SOLUTION_CAPSULE_PARTICIPANT_PATHS.join,
  });
}

export {
  normalizeRouteContext,
  normalizePayload,
  validateRedeemData,
  validateJoinResponse,
  OPAQUE_REFERENCE_PATTERN,
  ASSIGNED_NAME_PATTERN,
  MAX_ASSIGNED_NAME,
};
