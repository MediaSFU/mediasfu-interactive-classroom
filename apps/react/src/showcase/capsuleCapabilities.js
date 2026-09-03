import manifest from './externalMediaCapabilities.json';

/**
 * Capability claims come from the bundled external-media manifest. This module
 * is a read-only mirror: documentation may advertise support, but a live request additionally
 * needs deployment activation, account eligibility, and request authorization.
 * `supported === true` on its own never means a live action will succeed.
 */
export const CAPABILITY_MANIFEST_SOURCE = 'externalMediaCapabilities.json';
export const CAPABILITY_MANIFEST = Object.freeze(manifest);
export const CAPABILITY_GATES = Object.freeze(['support', 'activation', 'authorization']);
export const UNVERIFIED = 'unknown';

const GATE_COPY = Object.freeze({
  support: 'This capability is not part of the implemented product contract.',
  activation: 'This capability is not activated for this deployment.',
  authorization: 'This capability is not authorized for this account or request.',
});

export function listCapabilityIds() {
  return Object.keys(manifest.capabilities);
}

export function getCapabilityEntry(id) {
  return manifest.capabilities[id] || null;
}

/**
 * Throws for any capability id absent from the manifest so generated
 * documentation can never invent support from a route or surface name.
 */
export function assertDocumentedCapability(id) {
  const entry = getCapabilityEntry(id);
  if (!entry) {
    throw new Error(`Capability "${id}" is not declared in ${CAPABILITY_MANIFEST_SOURCE}.`);
  }
  return entry;
}

function activationGate(entry, activations) {
  if (!entry.supported) return false;
  const flags = entry.activation || [];
  if (flags.length === 0) return true;
  if (!activations || typeof activations !== 'object') {
    // No deployment evidence. An opt-in capability stays off; a default-on one
    // is reported as unverified rather than assumed live.
    return entry.defaultEnabled ? UNVERIFIED : false;
  }
  if (flags.some((flag) => activations[flag] === false)) return false;
  if (flags.every((flag) => activations[flag] === true)) return true;
  return entry.defaultEnabled ? UNVERIFIED : false;
}

function authorizationGate(entry, authorizations, id) {
  if (!entry.supported) return false;
  if (!authorizations || typeof authorizations !== 'object') return UNVERIFIED;
  const value = authorizations[id];
  if (value === true || value === false) return value;
  return UNVERIFIED;
}

function firstUnmetGate(gates) {
  return CAPABILITY_GATES.find((gate) => gates[gate] !== true) || null;
}

/**
 * Resolves the documentation claim and the three runtime gates separately.
 * `live` is true only when every gate is explicitly satisfied.
 */
export function resolveCapability(id, context = {}) {
  const entry = getCapabilityEntry(id);
  if (!entry) {
    return Object.freeze({
      id,
      label: id,
      declared: false,
      supported: false,
      status: 'undeclared',
      gates: Object.freeze({ support: false, activation: false, authorization: false }),
      unmetGate: 'support',
      live: false,
      notes: '',
      activation: Object.freeze([]),
      explanation: `Capability "${id}" is not declared in ${CAPABILITY_MANIFEST_SOURCE}.`,
    });
  }

  const gates = {
    support: Boolean(entry.supported),
    activation: activationGate(entry, context.activations),
    authorization: authorizationGate(entry, context.authorizations, id),
  };
  const unmetGate = firstUnmetGate(gates);
  const live = unmetGate === null;
  const unverified = !live && gates[unmetGate] === UNVERIFIED;
  const status = live ? 'live' : unverified ? 'unverified' : gates.support ? 'blocked' : 'unsupported';
  const explanation = live
    ? 'Supported, activated, and authorized for this request.'
    : unverified
      ? `Documented as supported, but ${unmetGate} has not been confirmed for this request.`
      : GATE_COPY[unmetGate];

  return Object.freeze({
    id,
    label: entry.label,
    declared: true,
    supported: gates.support,
    status,
    manifestStatus: entry.status,
    defaultEnabled: Boolean(entry.defaultEnabled),
    gates: Object.freeze(gates),
    unmetGate,
    live,
    notes: entry.notes || '',
    activation: Object.freeze([...(entry.activation || [])]),
    explanation,
  });
}

/**
 * Report for a blueprint's `requiredCapabilities`. `canRunLive` is the only
 * signal a launch path should read; everything else is presentation.
 */
export function buildCapabilityReport(requiredCapabilities = [], context = {}) {
  const capabilities = requiredCapabilities.map((id) => resolveCapability(id, context));
  const live = capabilities.filter((capability) => capability.live);
  const blocked = capabilities.filter((capability) => capability.status === 'blocked' || capability.status === 'unsupported' || capability.status === 'undeclared');
  const unverified = capabilities.filter((capability) => capability.status === 'unverified');

  return Object.freeze({
    capabilities: Object.freeze(capabilities),
    liveCount: live.length,
    blockedCount: blocked.length,
    unverifiedCount: unverified.length,
    total: capabilities.length,
    canRunLive: capabilities.length > 0 && blocked.length === 0 && unverified.length === 0,
    blocked: Object.freeze(blocked.map((capability) => capability.id)),
    unverified: Object.freeze(unverified.map((capability) => capability.id)),
    summary: capabilities.length === 0
      ? 'No media capability is required for this experience.'
      : blocked.length > 0
        ? `${blocked.length} of ${capabilities.length} required capabilities cannot run: ${blocked.map((capability) => capability.label).join(', ')}.`
        : unverified.length > 0
          ? `${unverified.length} of ${capabilities.length} required capabilities are documented but unconfirmed for this deployment.`
          : `All ${capabilities.length} required capabilities are supported, activated, and authorized.`,
  });
}

export default resolveCapability;
