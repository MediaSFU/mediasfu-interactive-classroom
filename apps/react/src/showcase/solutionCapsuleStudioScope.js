const SCOPE_HEADER = 'X-MediaSFU-Studio-Scope';
const MAX_SCOPE_LENGTH = 8192;

let activeScope = null;

function validOpaqueScope(value) {
  return typeof value === 'string'
    && value.length >= 32
    && value.length <= MAX_SCOPE_LENGTH
    && /^[\x21-\x7e]+$/.test(value);
}

function validExpiry(value) {
  const timestamp = Date.parse(value || '');
  return Number.isFinite(timestamp) && timestamp > Date.now();
}

/**
 * Accepts a Studio-issued, short-lived operator grant from an in-memory
 * handoff only. It is deliberately neither serialized nor attached to a URL,
 * DOM node, cookie, or browser storage.
 */
export function activateSolutionCapsuleStudioScope({ token, expiresAt } = {}) {
  if (!validOpaqueScope(token) || !validExpiry(expiresAt)) {
    activeScope = null;
    return false;
  }
  activeScope = Object.freeze({ token, expiresAt });
  return true;
}

export function clearSolutionCapsuleStudioScope() {
  activeScope = null;
}

export function getSolutionCapsuleStudioScopeHeaders() {
  if (!activeScope || !validExpiry(activeScope.expiresAt)) {
    activeScope = null;
    return null;
  }
  return Object.freeze({ [SCOPE_HEADER]: activeScope.token });
}

export const SOLUTION_CAPSULE_STUDIO_SCOPE_HEADER = SCOPE_HEADER;
