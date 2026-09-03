import Cookies from 'js-cookie';
import { SOLUTION_CAPSULE_API_BASE } from './solutionCapsuleConfig';
import {
  clearSolutionCapsuleStudioScope,
  getSolutionCapsuleStudioScopeHeaders,
} from './solutionCapsuleStudioScope';

const ACCESS_PATH = '/v1/studio/solution-capsules/access';
const BYO_LEASE_PATH = '/v1/studio/solution-capsules/byo-credentials';
const BYO_REVOKE_PATH = '/v1/studio/solution-capsules/byo-credentials/revoke';
const MANAGED_LEASE_PATH = '/v1/studio/solution-capsules/managed-widget';
const MANAGED_REVOKE_PATH = '/v1/studio/solution-capsules/managed-widget/revoke';

function studioError(message, code, statusCode = 0, responseData = null) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  error.responseData = responseData;
  return error;
}

function studioAuthorityHeader() {
  // An explicit Studio handoff is more specific than an ambient profile
  // cookie, so it wins when both are present. That prevents a stale browser
  // profile from masking a still-valid scoped Studio session.
  const scopeHeaders = getSolutionCapsuleStudioScopeHeaders();
  if (scopeHeaders) return scopeHeaders;
  const token = String(Cookies.get('token') || '').trim();
  if (token) return { Authorization: `Bearer ${token}` };
  throw studioError(
    'Open this from your signed-in profile or an active Studio-provisioned session to use Studio-backed rooms.',
    'STUDIO_AUTHORITY_REQUIRED',
    401,
  );
}

// Shared by non-widget Studio-backed solution clients. The helper preserves
// the same precedence rule: an active in-memory Studio scope wins over the
// ambient profile cookie, and neither authority is exposed to UI state.
export function getSolutionCapsuleStudioAuthorityHeaders() {
  return studioAuthorityHeader();
}

async function request(pathname, { method = 'GET', signal, body } = {}) {
  let response;
  try {
    const headers = studioAuthorityHeader();
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    response = await fetch(`${SOLUTION_CAPSULE_API_BASE}${pathname}`, {
      method,
      credentials: 'include',
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal,
    });
  } catch (cause) {
    if (cause?.code === 'STUDIO_AUTHORITY_REQUIRED') throw cause;
    throw studioError('Studio account capabilities are temporarily unavailable.', 'ACCESS_NETWORK_ERROR');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.success === false) {
    if (response.status === 401 || data?.code === 'STUDIO_SCOPE_EXPIRED' || data?.code === 'STUDIO_SCOPE_INVALID') {
      clearSolutionCapsuleStudioScope();
    }
    const authorityMismatch = response.status === 401
      && ['LOGIN_REQUIRED', 'STUDIO_SCOPE_EXPIRED', 'STUDIO_SCOPE_INVALID'].includes(String(data?.code || ''));
    throw studioError(
      authorityMismatch
        ? 'The account session shown in this page could not be verified by Studio. Sign out and sign in again, or open the showcase from an active Studio session.'
        : data?.message || data?.error || 'Studio account request failed.',
      data?.code || 'STUDIO_ACCESS_FAILED',
      response.status,
      data,
    );
  }
  return data;
}

export function normalizeSolutionCapsuleAccess(value) {
  if (value?.schemaVersion !== 1
    || value?.authenticated !== true
    || !value.capabilities
    || !value.quotas
    || !Array.isArray(value.limitations)) return null;
  const capabilityNames = ['byoRoomTesting', 'managedRoomTesting', 'widgetProvisioning'];
  if (!capabilityNames.every((name) => typeof value.capabilities[name] === 'boolean')) return null;
  const validQuota = (quota) => Number.isSafeInteger(quota?.used)
    && Number.isSafeInteger(quota?.max)
    && Number.isSafeInteger(quota?.remaining)
    && quota.used >= 0
    && quota.max >= 0
    && quota.remaining >= 0;
  if (!validQuota(value.quotas.disposableKeys) || !validQuota(value.quotas.widgets)) return null;
  return Object.freeze({
    schemaVersion: 1,
    authenticated: true,
    account: Object.freeze({
      displayName: String(value.account?.displayName || 'Signed-in profile').slice(0, 100),
      subscriptionActive: value.account?.subscriptionActive === true,
    }),
    capabilities: Object.freeze({ ...value.capabilities }),
    quotas: Object.freeze({
      disposableKeys: Object.freeze({ ...value.quotas.disposableKeys }),
      widgets: Object.freeze({ ...value.quotas.widgets }),
    }),
    limitations: Object.freeze(value.limitations.map((item) => Object.freeze({
      code: String(item?.code || '').slice(0, 80),
      message: String(item?.message || '').slice(0, 300),
      action: String(item?.action || '').slice(0, 80),
      href: String(item?.href || '').startsWith('/') ? String(item.href).slice(0, 200) : '',
    })).filter((item) => item.code && item.message)),
  });

}

export async function readSolutionCapsuleStudioAccess({ signal } = {}) {
  const data = await request(ACCESS_PATH, { signal });
  const access = normalizeSolutionCapsuleAccess(data?.access);
  if (!access) throw studioError('Studio returned an invalid capability response.', 'INVALID_ACCESS_RESPONSE');
  return access;
}

export async function leaseSolutionCapsuleByoCredentials({ signal } = {}) {
  const data = await request(BYO_LEASE_PATH, { method: 'POST', signal });
  const lease = data?.lease;
  if (lease?.schemaVersion !== 1
    || !/^[a-f0-9]{32}$/.test(String(lease?.leaseId || ''))
    || !/^[A-Za-z0-9._-]{1,128}$/.test(String(lease?.credentials?.apiUserName || ''))
    || !/^tempsand[a-f0-9]{56}$/.test(String(lease?.credentials?.apiKey || ''))
    || !Array.isArray(lease.allowedOperations)
    || !lease.allowedOperations.includes('createRoom')
    || !Number.isFinite(Date.parse(lease.expiresAt || ''))) {
    throw studioError('Studio returned an invalid short-lived credential.', 'INVALID_LEASE_RESPONSE');
  }
  return {
    leaseId: lease.leaseId,
    credentials: {
      apiUserName: lease.credentials.apiUserName,
      apiKey: lease.credentials.apiKey,
    },
    expiresAt: lease.expiresAt,
  };
}

export async function revokeSolutionCapsuleByoCredentials({ leaseId, signal } = {}) {
  if (!/^[a-f0-9]{32}$/.test(String(leaseId || ''))) {
    throw studioError('A bounded BYO Studio lease reference is required.', 'INVALID_LEASE_REFERENCE');
  }
  const data = await request(BYO_REVOKE_PATH, { method: 'POST', signal, body: { leaseId } });
  if (data?.revoked !== true) throw studioError('Studio did not confirm credential revocation.', 'INVALID_REVOKE_RESPONSE');
  return true;
}

export async function leaseSolutionCapsuleManagedWidget({ signal } = {}) {
  const data = await request(MANAGED_LEASE_PATH, { method: 'POST', signal });
  const lease = data?.lease;
  if (lease?.schemaVersion !== 1
    || !/^wk_sc_[A-Za-z0-9_-]{40}$/.test(String(lease?.widgetKey || ''))
    || !/^[A-Za-z0-9_-]{32}$/.test(String(lease?.createCode || ''))
    || !/^[a-f0-9]{32}$/.test(String(lease?.leaseId || ''))
    || !Number.isFinite(Date.parse(lease?.expiresAt || ''))) {
    throw studioError('Studio returned an invalid Managed widget lease.', 'INVALID_MANAGED_LEASE_RESPONSE');
  }
  return {
    widgetKey: lease.widgetKey,
    createCode: lease.createCode,
    leaseId: lease.leaseId,
    expiresAt: lease.expiresAt,
  };
}

export async function revokeSolutionCapsuleManagedWidget({ leaseId, signal } = {}) {
  if (!/^[a-f0-9]{32}$/.test(String(leaseId || ''))) {
    throw studioError('A bounded Managed Studio lease reference is required.', 'INVALID_LEASE_REFERENCE');
  }
  const data = await request(MANAGED_REVOKE_PATH, {
    method: 'POST',
    signal,
    body: { leaseId },
  });
  if (data?.revoked !== true) {
    throw studioError('Studio did not confirm Managed widget revocation.', 'INVALID_MANAGED_REVOKE_RESPONSE');
  }
  return true;
}

export const SOLUTION_CAPSULE_STUDIO_PATHS = Object.freeze({
  access: ACCESS_PATH,
  byoLease: BYO_LEASE_PATH,
  byoRevoke: BYO_REVOKE_PATH,
  managedLease: MANAGED_LEASE_PATH,
  managedRevoke: MANAGED_REVOKE_PATH,
});
