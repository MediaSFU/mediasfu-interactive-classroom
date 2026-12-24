import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { URL } from 'node:url';
import { signAssist, signLanguageProblem, signLanguageSetting } from './sign-language.mjs';

export const DEFAULT_ROOM_API_URL = 'https://mediasfu.com/v1/rooms/';
const PACK = 'interactive-classroom';
const idempotencyPattern = /^[\x21-\x7e]{8,128}$/;
const namePattern = /^[A-Za-z][A-Za-z0-9]*(?: [A-Za-z0-9]+)*$/;

const token = () => randomBytes(32).toString('base64url');
const expires = (milliseconds = 2 * 60 * 60 * 1000) => new Date(Date.now() + milliseconds).toISOString();
const roomNameOf = (data) => data?.meetingID || data?.meetingId || data?.roomName || data?.roomId || '';
const boundedTimeout = (value) => Math.min(15000, Math.max(1000, Number(value) || 8000));
const isExpired = (value) => Boolean(value?.expiresAt && Date.parse(value.expiresAt) <= Date.now());
const setBounded = (map, key, value, limit) => {
  if (map.size >= limit && !map.has(key)) map.delete(map.keys().next().value);
  map.set(key, value);
};
const stableJson = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
};

async function readBody(request) {
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (Buffer.byteLength(raw) > 32768) throw Object.assign(new Error('Request is too large.'), { statusCode: 413 });
  }
  try { return JSON.parse(raw || '{}'); }
  catch { throw Object.assign(new Error('Request body must be JSON.'), { statusCode: 400 }); }
}

function requestOrigin(request) {
  const candidate = String(request.headers.origin || '').trim();
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      if (['http:', 'https:'].includes(parsed.protocol)) return parsed.origin;
    } catch { /* use host fallback */ }
  }
  return `http://${String(request.headers.host || '127.0.0.1:4179')}`;
}

function idempotencyKey(request) {
  const value = request.headers['idempotency-key'];
  if (typeof value !== 'string' || !idempotencyPattern.test(value)) {
    throw Object.assign(new Error('A valid Idempotency-Key header is required.'), { statusCode: 400 });
  }
  return value;
}

function assertName(value, label) {
  const name = String(value || '').trim();
  if (name.length < 2 || name.length > 24 || !namePattern.test(name)) {
    throw Object.assign(new Error(`${label}: use 2 to 24 letters, digits or single spaces, starting with a letter.`), { statusCode: 400 });
  }
  return name;
}

// MediaSFU knows each person by a short name without spaces. The full name goes along as displayName.
function person(name) {
  const userName = name.replace(/ /g, '').slice(0, 10);
  return userName === name ? { userName } : { userName, displayName: name };
}

function normalizeUpstreamRoom(value) {
  const data = value?.data && typeof value.data === 'object' ? value.data : value;
  const roomName = String(roomNameOf(data));
  const secret = String(data?.secret || '');
  const link = String(data?.link || '');
  if (!roomName || !secret || !link) throw Object.assign(new Error('MediaSFU returned an incomplete room response.'), { statusCode: 502 });
  return { roomName, secret, link, expiresAt: expires() };
}

export function createClassroomServer({ env = process.env, fetchImpl = fetch } = {}) {
  const apiUserName = env.MEDIASFU_API_USERNAME;
  const apiKey = env.MEDIASFU_API_KEY;
  const roomApiUrl = env.MEDIASFU_ROOM_API_URL || DEFAULT_ROOM_API_URL;
  const allowedOrigin = String(env.CORS_ORIGIN || 'http://127.0.0.1:4179').trim();
  let allowedOriginUrl;
  try { allowedOriginUrl = new URL(allowedOrigin); } catch { throw new Error('CORS_ORIGIN must be one exact HTTP(S) origin.'); }
  if (!['http:', 'https:'].includes(allowedOriginUrl.protocol)
    || allowedOriginUrl.origin !== allowedOrigin || allowedOrigin === '*') {
    throw new Error('CORS_ORIGIN must be one exact HTTP(S) origin.');
  }
  const timeoutMs = boundedTimeout(env.MEDIASFU_UPSTREAM_TIMEOUT_MS);
  const signLanguage = signLanguageSetting(env.SIGN_LANGUAGE);
  const grants = new Map();
  const rooms = new Map();
  const idempotentResponses = new Map();
  const inFlight = new Map();
  const maxStateEntries = Math.min(10000, Math.max(100, Number(env.MEDIASFU_MAX_STATE_ENTRIES) || 2000));

  const send = (response, status, value) => {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': allowedOrigin,
      vary: 'Origin',
      'access-control-allow-headers': 'content-type,idempotency-key',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
    });
    response.end(JSON.stringify(value));
  };

  const upstream = async (payload, key, { allowEmpty = false } = {}) => {
    if (!apiUserName || !apiKey) throw Object.assign(new Error('Backend MediaSFU credentials are not configured.'), { statusCode: 503 });
    let response;
    try {
      response = await fetchImpl(roomApiUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiUserName}:${apiKey}`,
          ...(key ? { 'idempotency-key': key } : {}),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const timedOut = error?.name === 'AbortError' || error?.name === 'TimeoutError';
      throw Object.assign(new Error(timedOut ? 'MediaSFU room request timed out.' : 'MediaSFU room request failed.'), { statusCode: timedOut ? 504 : 502 });
    }
    const raw = await response.text();
    let value;
    const trimmed = raw.replace(/^\uFEFF/, '').trim();
    if (!trimmed && allowEmpty && response.ok) return { success: true };
    try { value = JSON.parse(trimmed); }
    catch { throw Object.assign(new Error('MediaSFU returned unreadable JSON.'), { statusCode: 502, upstream: true }); }
    if (!response.ok || value?.success === false) {
      const detail = String(value?.error || value?.message || '').toLowerCase();
      const roomNotFound = response.status === 404 || /room|meeting/.test(detail) && /not[ -]?found|does not exist|already ended/.test(detail);
      throw Object.assign(new Error(roomNotFound ? 'MediaSFU room was not found.' : signLanguageProblem(value?.code) || 'MediaSFU room request was rejected.'), {
        statusCode: response.status >= 500 ? 502 : 400,
        upstream: true,
        roomNotFound,
      });
    }
    return value;
  };

  return http.createServer(async (request, response) => {
    const url = new URL(request.url || '/', 'http://localhost');
    try {
      if (request.method === 'GET' && url.pathname === '/health') {
        return send(response, 200, { success: true, data: { status: 'ok', service: 'mediasfu-interactive-classroom', configured: Boolean(apiUserName && apiKey) } });
      }

      // CORS headers alone do not stop a cross-site POST from reaching the
      // account-backed room API. Reject every browser mutation unless it came
      // from the one configured application origin.
      if (request.headers.origin !== allowedOrigin) {
        throw Object.assign(new Error('Request origin is not allowed.'), { statusCode: 403 });
      }
      if (request.method === 'OPTIONS') return send(response, 204, {});

      if (request.method === 'POST' && url.pathname === '/v1/studio/solution-capsules/room-context') {
        const input = await readBody(request);
        if (input.pack !== PACK || input.mode !== 'guest') throw Object.assign(new Error('Invalid classroom context.'), { statusCode: 400 });
        const grant = token();
        const expiresAt = expires(10 * 60 * 1000);
        setBounded(grants, grant, { type: 'create', expiresAt }, maxStateEntries);
        return send(response, 200, { success: true, data: { grant, pack: PACK, origin: requestOrigin(request), action: 'create', expiresAt } });
      }

      if (request.method === 'POST' && url.pathname === '/v1/solution-capsules/rooms') {
        const key = idempotencyKey(request);
        const input = await readBody(request);
        const grant = grants.get(String(input.grant || ''));
        if (!grant || grant.type !== 'create' || input.pack !== PACK) throw Object.assign(new Error('Room creation grant is invalid or expired.'), { statusCode: 403 });
        const teacherName = assertName(input.payload?.userName || 'Teacher', 'Teacher name');
        if (isExpired(grant)) {
          grants.delete(String(input.grant));
          throw Object.assign(new Error('Room creation grant is invalid or expired.'), { statusCode: 403 });
        }
        const fingerprint = stableJson({ pack: input.pack, payload: input.payload || {} });
        let cached = idempotentResponses.get(key);
        if (cached && isExpired(cached)) { idempotentResponses.delete(key); cached = undefined; }
        if (cached) {
          if (cached.fingerprint !== fingerprint) throw Object.assign(new Error('Idempotency-Key was already used for a different request.'), { statusCode: 409 });
          grants.delete(String(input.grant));
          return send(response, cached.status, cached.value);
        }
        const pending = inFlight.get(key);
        if (pending) {
          if (pending.fingerprint !== fingerprint) throw Object.assign(new Error('Idempotency-Key was already used for a different request.'), { statusCode: 409 });
          const result = await pending.promise;
          grants.delete(String(input.grant));
          return send(response, result.status, result.value);
        }
        const operation = (async () => {
          const created = normalizeUpstreamRoom(await upstream({
            action: 'create', ...person(teacherName), duration: 120, eventType: 'webinar', recordOnly: false,
            // The signing avatar takes a place of its own, so the class keeps its six.
            capacity: signLanguage ? 7 : 6,
            ...(signLanguage ? { signAssist: signAssist(signLanguage) } : {}),
          }, key));
          grants.delete(String(input.grant));
          const endGrant = token();
          setBounded(rooms, endGrant, { ...created, ended: false }, maxStateEntries);
          const value = { success: true, data: { ...created, endGrant } };
          const result = { status: 201, value };
          setBounded(idempotentResponses, key, { ...result, fingerprint, roomName: created.roomName, expiresAt: expires(24 * 60 * 60 * 1000) }, maxStateEntries);
          return result;
        })();
        inFlight.set(key, { fingerprint, promise: operation });
        try { const result = await operation; return send(response, result.status, result.value); }
        finally { inFlight.delete(key); }
      }

      if (request.method === 'POST' && url.pathname === '/v1/solution-capsules/invitations') {
        const key = idempotencyKey(request);
        const input = await readBody(request);
        const room = rooms.get(String(input.grant || ''));
        if (!room || room.ended || isExpired(room) || input.pack !== PACK) throw Object.assign(new Error('Classroom is not available for invitations.'), { statusCode: 403 });
        const assignedName = input.assignedName ? assertName(input.assignedName, 'Learner name') : undefined;
        const fingerprint = stableJson({ grant: input.grant, pack: input.pack, assignedName: assignedName || null });
        let cached = idempotentResponses.get(key);
        if (cached && isExpired(cached)) { idempotentResponses.delete(key); cached = undefined; }
        if (cached) {
          if (cached.fingerprint !== fingerprint) throw Object.assign(new Error('Idempotency-Key was already used for a different request.'), { statusCode: 409 });
          return send(response, cached.status, cached.value);
        }
        const invite = token();
        const expiresAt = expires(60 * 60 * 1000);
        setBounded(grants, invite, { type: 'invite', room, assignedName, expiresAt, origin: requestOrigin(request) }, maxStateEntries);
        const value = { success: true, data: { invite, pack: PACK, origin: requestOrigin(request), action: 'join', expiresAt } };
        setBounded(idempotentResponses, key, { status: 201, value, fingerprint, roomName: room.roomName, expiresAt: expires(24 * 60 * 60 * 1000) }, maxStateEntries);
        return send(response, 201, value);
      }

      if (request.method === 'POST' && url.pathname === '/v1/solution-capsules/invitations/redeem') {
        const input = await readBody(request);
        const invite = grants.get(String(input.reference || ''));
        if (!invite || invite.type !== 'invite' || input.pack !== PACK || isExpired(invite) || invite.room.ended || isExpired(invite.room)) throw Object.assign(new Error('Learner invitation is invalid or already used.'), { statusCode: 403 });
        grants.delete(String(input.reference));
        const grant = token();
        setBounded(grants, grant, { type: 'join', room: invite.room, assignedName: invite.assignedName, expiresAt: invite.expiresAt }, maxStateEntries);
        return send(response, 200, { success: true, data: { grant, pack: PACK, origin: requestOrigin(request), action: 'join', roomName: invite.room.roomName, expiresAt: invite.expiresAt, ...(invite.assignedName ? { assignedName: person(invite.assignedName).userName } : {}) } });
      }

      if (request.method === 'POST' && url.pathname === '/v1/solution-capsules/rooms/join') {
        const key = idempotencyKey(request);
        const input = await readBody(request);
        const grant = grants.get(String(input.grant || ''));
        if (!grant || grant.type !== 'join' || input.pack !== PACK || isExpired(grant) || grant.room.ended || isExpired(grant.room)) throw Object.assign(new Error('Learner join grant is invalid or already used.'), { statusCode: 403 });
        const learnerName = assertName(grant.assignedName || input.payload?.userName, 'Learner name');
        const fingerprint = stableJson({ pack: input.pack, roomName: grant.room.roomName, payload: input.payload || {}, assignedName: grant.assignedName || null });
        let cached = idempotentResponses.get(key);
        if (cached && isExpired(cached)) { idempotentResponses.delete(key); cached = undefined; }
        if (cached) {
          if (cached.fingerprint !== fingerprint) throw Object.assign(new Error('Idempotency-Key was already used for a different request.'), { statusCode: 409 });
          grants.delete(String(input.grant));
          return send(response, cached.status, cached.value);
        }
        const joined = normalizeUpstreamRoom(await upstream({ action: 'join', meetingID: grant.room.roomName, ...person(learnerName) }, key));
        grants.delete(String(input.grant));
        const value = { success: true, data: joined };
        setBounded(idempotentResponses, key, { status: 200, value, fingerprint, roomName: grant.room.roomName, expiresAt: expires(24 * 60 * 60 * 1000) }, maxStateEntries);
        return send(response, 200, value);
      }

      if (request.method === 'POST' && url.pathname === '/v1/solution-capsules/rooms/end') {
        const input = await readBody(request);
        const room = rooms.get(String(input.grant || ''));
        if (!room || input.pack !== PACK) throw Object.assign(new Error('Classroom end authority is invalid.'), { statusCode: 403 });
        const alreadyApplied = room.ended;
        if (!room.ended) {
          try { await upstream({ action: 'delete', meetingID: room.roomName }, undefined, { allowEmpty: true }); }
          catch (error) {
            if (!error.roomNotFound) throw error;
          }
          room.ended = true;
          for (const [key, cached] of idempotentResponses) if (cached.roomName === room.roomName || cached.value?.data?.roomName === room.roomName) idempotentResponses.delete(key);
        }
        return send(response, 200, { success: true, data: { outcome: 'ended', alreadyApplied, residue: 'clear' } });
      }

      return send(response, 404, { success: false, error: 'Not found.' });
    } catch (error) {
      return send(response, Number(error.statusCode) || 500, { success: false, error: error.message || 'Unexpected server error.' });
    }
  });
}
