import { assertDocumentedCapability, buildCapabilityReport } from './capsuleCapabilities';

/**
 * Serializable recipes are deliberately data-only. Runtime code resolves an
 * action or template through these allow-lists; recipe JSON never carries a
 * callback, credential, endpoint, or arbitrary source snippet.
 */
export const EXPERIENCE_RECIPE_SCHEMA_VERSION = 1;
export const RECIPE_ACTION_IDS = Object.freeze([
  'room.create', 'room.join', 'media.microphone.toggle', 'media.camera.toggle',
  'media.screen.toggle', 'room.leave', 'room.end', 'room.reconnect',
]);
export const RECIPE_TEMPLATE_IDS = Object.freeze(['react.create-join-media.v1']);
export const RECIPE_CREDENTIAL_MODES = Object.freeze(['managed', 'bring-your-own']);
const RECIPE_ROLE_IDS = Object.freeze(['host', 'cohost', 'participant']);
// Recipes are an import-safe, JSON-shaped contract. Keep the root deliberately
// narrow so a future UI cannot smuggle runtime configuration into the catalog.
const RECIPE_TOP_LEVEL_KEYS = Object.freeze([
  'schemaVersion', 'id', 'version', 'title', 'family', 'visibility', 'readiness',
  'verification', 'outcomes', 'audience', 'prerequisites', 'credentialModes',
  'roles', 'capabilities', 'session', 'surfaces', 'steps', 'artifacts', 'fixture',
  'live', 'verificationPlan',
]);

const FORBIDDEN_PAYLOAD_KEYS = new Set([
  'apikey', 'apiusername', 'password', 'secret', 'clientsecret', 'privkey',
  'privatekey', 'token', 'accesstoken', 'refreshtoken', 'authtoken',
  'credential', 'credentials', 'authorization', 'cookie', 'endpoint',
  'endpointurl', 'callback', 'callbackurl', 'source', 'sourcecode',
  'executable', 'script', 'command', 'remotepath',
]);

// Normalize keys before matching so camelCase, underscores, and suffixes cannot disguise sensitive runtime payloads. Generic labels such as adapterKey remain allowed.
const FORBIDDEN_PAYLOAD_KEY_FRAGMENTS = Object.freeze([
  'apikey', 'apiusername', 'password', 'secret', 'clientsecret', 'privkey',
  'privatekey', 'token', 'credential', 'authorization', 'cookie', 'endpoint',
  'callback', 'source', 'executable', 'script', 'command', 'remotepath',
]);

const URL_OR_REMOTE_OPERATION = /(?:https?|wss?|ssh|scp|sftp):\/\/|(?:^|\s)(?:ssh|scp|rsync)\s+/i;
const REMOTE_OPERATION_PATH = /^(?:\\\\|[a-z]:[\\/](?:users|programdata|windows)[\\/]|\/(?:home|opt|etc|var|srv|root)(?:\/|$)|~\/)/i;
const EXECUTABLE_SOURCE = /(?:^|\s)(?:javascript:|data:text\/javascript|function\s*\(|(?:async\s+)?\([^)]*\)\s*=>|eval\s*\()/i;

const normalizePayloadKey = (key) => key.replace(/[^a-z0-9]/gi, '').toLowerCase();
const isForbiddenPayloadKey = (key, path) => {
  const normalizedKey = normalizePayloadKey(key);
  if (normalizedKey === 'credentialmodes' && path === 'recipe.credentialModes') return false; // root schema metadata, not secret material
  return FORBIDDEN_PAYLOAD_KEYS.has(normalizedKey)
    || FORBIDDEN_PAYLOAD_KEY_FRAGMENTS.some((fragment) => normalizedKey.includes(fragment));
};
const isPlainDataObject = (value) => {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

function validateDataOnly(value, path, errors, ancestors = new WeakSet()) {
  const valueType = typeof value;
  if (value === null || valueType === 'string' || valueType === 'boolean') {
    if (valueType === 'string' && (URL_OR_REMOTE_OPERATION.test(value) || REMOTE_OPERATION_PATH.test(value) || EXECUTABLE_SOURCE.test(value))) {
      errors.push(`${path} must not contain an endpoint, remote operation path, or executable source.`);
    }
    return;
  }
  if (valueType === 'number') {
    if (!Number.isFinite(value)) errors.push(`${path} must be a finite JSON number.`);
    return;
  }
  if (valueType === 'undefined' || valueType === 'function' || valueType === 'symbol' || valueType === 'bigint') {
    errors.push(`${path} must contain JSON data only; ${valueType} is not allowed.`);
    return;
  }
  if (valueType !== 'object') {
    errors.push(`${path} has an unsupported value type.`);
    return;
  }
  if (ancestors.has(value)) {
    errors.push(`${path} must not contain cyclic data.`);
    return;
  }
  if (!Array.isArray(value) && !isPlainDataObject(value)) {
    errors.push(`${path} must use plain JSON objects or arrays.`);
    return;
  }

  ancestors.add(value);
  if (Object.getOwnPropertySymbols(value).length) errors.push(`${path} must not contain symbol keys.`);
  Object.keys(value).forEach((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    const childPath = Array.isArray(value) ? `${path}[${key}]` : `${path}.${key}`;
    if (descriptor?.get || descriptor?.set) {
      errors.push(`${childPath} must not use getters or setters.`);
      return;
    }
    if (!Array.isArray(value) && isForbiddenPayloadKey(key, childPath)) {
      errors.push(`${childPath} is a private or executable payload field and is not allowed.`);
      return;
    }
    validateDataOnly(value[key], childPath, errors, ancestors);
  });
  ancestors.delete(value);
}

const freezeList = (values) => Object.freeze(values.map((value) => Object.freeze(value)));
const foundationRecipe = ({ id, title, outcomes, roles, session, steps, live, verificationPlan, readiness = 'runnable' }) => Object.freeze({
  schemaVersion: EXPERIENCE_RECIPE_SCHEMA_VERSION,
  id,
  version: '1.0.0',
  title,
  family: 'foundation',
  visibility: 'internal',
  readiness,
  verification: 'automated',
  outcomes: Object.freeze(outcomes),
  audience: 'React developers integrating MediaSFU without replacing existing widgets',
  prerequisites: Object.freeze(['A MediaSFU API credential exchange or managed session broker.', 'A browser with approved media permissions when the room requires media.']),
  credentialModes: Object.freeze(['managed', 'bring-your-own']),
  roles: Object.freeze(roles),
  capabilities: Object.freeze(['webrtc']),
  session: Object.freeze(session),
  surfaces: freezeList(roles.map((role) => ({ role, rendererKey: 'capsule-headless-room', layoutKey: 'custom-domain-ui' }))),
  steps: freezeList(steps),
  artifacts: freezeList([{ framework: 'react', templateId: 'react.create-join-media.v1', files: ['src/App.jsx', 'src/RoomControls.jsx'], variables: ['credentialMode', 'eventType', 'capacity'] }]),
  live: Object.freeze(live),
  verificationPlan: Object.freeze(verificationPlan),
});

export const CREATE_JOIN_MEDIA_V1 = foundationRecipe({
  id: 'create-join-media-v1',
  title: 'Create, join, and control room media',
  outcomes: ['A host creates and joins a room; a participant can join; each role can control permitted media.'],
  roles: ['host', 'participant'],
  session: { eventType: 'conference', capacity: 4, duration: 900, roomPolicy: 'host-create-participant-join', cleanupPolicy: 'host-end-or-expiry' },
  steps: [
    { actionId: 'room.create', actor: 'host', preconditions: ['credential-mode-selected'], expectedEvents: ['room-created', 'host-joined'], evidence: ['room-name', 'validated-socket'] },
    { actionId: 'room.join', actor: 'participant', preconditions: ['join-link', 'credential-mode-selected'], expectedEvents: ['participant-joined'], evidence: ['participant-presence'] },
    { actionId: 'media.microphone.toggle', actor: 'host', preconditions: ['validated-socket', 'audio-permission'], expectedEvents: ['audio-state-changed'], evidence: ['audioAlreadyOn'] },
    { actionId: 'media.camera.toggle', actor: 'host', preconditions: ['validated-socket', 'video-permission'], expectedEvents: ['video-state-changed'], evidence: ['videoAlreadyOn'] },
    { actionId: 'media.screen.toggle', actor: 'host', preconditions: ['validated-socket', 'screen-permission'], expectedEvents: ['screen-state-changed'], evidence: ['shareScreenStarted'] },
    { actionId: 'room.leave', actor: 'participant', preconditions: ['joined'], expectedEvents: ['participant-left'], expectedEffect: 'exit-requested', evidence: ['participant-presence'] },
    { actionId: 'room.end', actor: 'host', preconditions: ['joined', 'authorized-room-management-adapter'], expectedEvents: ['room-ended'], expectedEffect: 'server-confirmed', evidence: ['teardown-requested'] },
  ],
  live: { adapterKey: 'capsule-room-broker', endAdapterKey: 'authorized-room-management-adapter', adapterRequired: true, failureMode: 'fail-closed', provisioningProfile: 'managed-disposable-or-byo' },
  verificationPlan: { browsers: ['chromium'], assertions: ['host-create-join', 'participant-join', 'media-controls', 'leave-end'], screenshots: ['host-ready', 'participant-ready'], teardownAssertions: ['room-ended-or-expired'] },
});

export const ROOM_CREATE_V1 = foundationRecipe({
  id: 'room-create-v1',
  title: 'Create and join a room as host',
  readiness: 'fixture',
  outcomes: ['A host creates a room and receives the normalized joined state.'],
  roles: ['host'],
  session: { eventType: 'conference', capacity: 4, duration: 900, roomPolicy: 'host-create', cleanupPolicy: 'host-end-or-expiry' },
  steps: [{ actionId: 'room.create', actor: 'host', preconditions: ['credential-mode-selected'], expectedEvents: ['room-created', 'host-joined'], evidence: ['room-name', 'validated-socket'] }],
  live: { adapterKey: 'capsule-room-broker', provisioningProfile: 'managed-disposable-or-byo' },
  verificationPlan: { browsers: ['chromium'], assertions: ['host-create-join'], screenshots: ['host-ready'], teardownAssertions: ['room-ended-or-expired'] },
});

export const ROOM_JOIN_V1 = foundationRecipe({
  id: 'room-join-v1',
  title: 'Join a room as participant or cohost',
  readiness: 'fixture',
  outcomes: ['A participant or cohost joins a room and receives normalized room state.'],
  roles: ['participant', 'cohost'],
  session: { eventType: 'conference', capacity: 4, duration: 900, roomPolicy: 'participant-or-cohost-join', cleanupPolicy: 'host-end-or-expiry' },
  steps: [
    { actionId: 'room.join', actor: 'participant', preconditions: ['join-link', 'credential-mode-selected'], expectedEvents: ['participant-joined'], evidence: ['participant-presence'] },
    { actionId: 'room.join', actor: 'cohost', preconditions: ['join-link', 'credential-mode-selected'], expectedEvents: ['cohost-joined'], evidence: ['participant-presence'] },
  ],
  live: { adapterKey: 'capsule-room-broker', provisioningProfile: 'managed-disposable-or-byo' },
  verificationPlan: { browsers: ['chromium'], assertions: ['participant-join', 'cohost-join'], screenshots: ['participant-ready'], teardownAssertions: ['host-end-or-expiry'] },
});

export const ROOM_LEAVE_V1 = foundationRecipe({
  id: 'room-leave-v1',
  title: 'Leave a room without ending it',
  readiness: 'fixture',
  outcomes: ['A participant or cohost requests local exit without changing room ownership.'],
  roles: ['participant', 'cohost'],
  session: { eventType: 'conference', capacity: 4, duration: 900, roomPolicy: 'participant-or-cohost-self-exit', cleanupPolicy: 'host-end-or-expiry' },
  steps: [
    { actionId: 'room.leave', actor: 'participant', preconditions: ['joined'], expectedEvents: ['exit-requested'], expectedEffect: 'exit-requested', evidence: ['local-exit-request'] },
    { actionId: 'room.leave', actor: 'cohost', preconditions: ['joined'], expectedEvents: ['exit-requested'], expectedEffect: 'exit-requested', evidence: ['local-exit-request'] },
  ],
  live: { adapterKey: 'sdk-confirm-exit', effect: 'exit-requested' },
  verificationPlan: { browsers: ['chromium'], assertions: ['participant-leave', 'cohost-leave'], screenshots: ['exit-requested'], teardownAssertions: ['room-remains-for-host'] },
});

export const ROOM_END_V1 = foundationRecipe({
  id: 'room-end-v1',
  title: 'End a room as host',
  readiness: 'fixture',
  outcomes: ['A host ends a room only after an authorized room-management adapter confirms it.'],
  roles: ['host'],
  session: { eventType: 'conference', capacity: 4, duration: 900, roomPolicy: 'host-end-only', cleanupPolicy: 'authorized-host-end' },
  steps: [{ actionId: 'room.end', actor: 'host', preconditions: ['joined', 'authorized-room-management-adapter'], expectedEvents: ['room-ended'], expectedEffect: 'server-confirmed', evidence: ['adapter-confirmation'] }],
  live: { adapterKey: 'authorized-room-management-adapter', adapterRequired: true, effect: 'server-confirmed', failureMode: 'fail-closed' },
  verificationPlan: { browsers: ['chromium'], assertions: ['host-end-after-adapter-confirmation'], screenshots: ['room-ended'], teardownAssertions: ['server-confirmed'] },
});

export const ROOM_RECONNECT_V1 = foundationRecipe({
  id: 'room-reconnect-v1',
  title: 'Reconnect a room session',
  readiness: 'fixture',
  outcomes: ['A joined role reconnects only through a supplied room reconnect adapter.'],
  roles: ['host', 'cohost', 'participant'],
  session: { eventType: 'conference', capacity: 4, duration: 900, roomPolicy: 'role-preserving-reconnect', cleanupPolicy: 'host-end-or-expiry' },
  steps: [
    { actionId: 'room.reconnect', actor: 'host', preconditions: ['joined', 'room-reconnect-adapter'], expectedEvents: ['reconnect-confirmed'], evidence: ['adapter-confirmation'] },
    { actionId: 'room.reconnect', actor: 'cohost', preconditions: ['joined', 'room-reconnect-adapter'], expectedEvents: ['reconnect-confirmed'], evidence: ['adapter-confirmation'] },
    { actionId: 'room.reconnect', actor: 'participant', preconditions: ['joined', 'room-reconnect-adapter'], expectedEvents: ['reconnect-confirmed'], evidence: ['adapter-confirmation'] },
  ],
  live: { adapterKey: 'room-reconnect-adapter', adapterRequired: true, failureMode: 'fail-closed' },
  verificationPlan: { browsers: ['chromium'], assertions: ['adapter-required', 'reconnect-after-adapter-confirmation'], screenshots: ['reconnected'], teardownAssertions: ['room-remains-available'] },
});

export const EXPERIENCE_RECIPES = Object.freeze([
  CREATE_JOIN_MEDIA_V1,
  ROOM_CREATE_V1,
  ROOM_JOIN_V1,
  ROOM_LEAVE_V1,
  ROOM_END_V1,
  ROOM_RECONNECT_V1,
]);

export function getExperienceRecipe(id) {
  return EXPERIENCE_RECIPES.find((recipe) => recipe.id === id) || null;
}

export function validateExperienceRecipe(recipe) {
  const errors = [];
  if (!recipe || typeof recipe !== 'object') return Object.freeze({ valid: false, errors: Object.freeze(['Recipe must be an object.']) });
  if (Array.isArray(recipe) || !isPlainDataObject(recipe)) {
    return Object.freeze({ valid: false, errors: Object.freeze(['Recipe must be a plain data object.']) });
  }
  Object.keys(recipe).forEach((key) => {
    if (!RECIPE_TOP_LEVEL_KEYS.includes(key)) errors.push(`${key} is not an allowed recipe field.`);
  });
  validateDataOnly(recipe, 'recipe', errors);
  ['schemaVersion', 'id', 'version', 'title', 'family', 'visibility', 'readiness', 'verification'].forEach((key) => {
    if (!recipe[key]) errors.push(`${key} is required.`);
  });
  if (recipe.schemaVersion !== EXPERIENCE_RECIPE_SCHEMA_VERSION) errors.push(`Unsupported schema version ${recipe.schemaVersion}.`);
  if (!['public', 'internal', 'hidden'].includes(recipe.visibility)) errors.push('visibility must be public, internal, or hidden.');
  if (!['concept', 'fixture', 'runnable', 'live'].includes(recipe.readiness)) errors.push('readiness is invalid.');
  if (!['unverified', 'automated', 'browser-verified'].includes(recipe.verification)) errors.push('verification is invalid.');
  if (!Array.isArray(recipe.credentialModes) || recipe.credentialModes.some((mode) => !RECIPE_CREDENTIAL_MODES.includes(mode))) errors.push('credentialModes must use approved modes.');
  if (!Array.isArray(recipe.roles) || recipe.roles.length === 0) {
    errors.push('roles must be a non-empty list of approved roles.');
  } else {
    if (recipe.roles.some((role) => !RECIPE_ROLE_IDS.includes(role))) errors.push('roles must use approved role IDs.');
    if (new Set(recipe.roles).size !== recipe.roles.length) errors.push('roles must not contain duplicates.');
  }
  if (!Array.isArray(recipe.steps)) {
    errors.push('steps must be an array of declarative actions.');
  } else {
    recipe.steps.forEach((step, index) => {
      const path = `steps[${index}]`;
      if (!isPlainDataObject(step)) {
        errors.push(`${path} must be a plain data object.`);
        return;
      }
      if (!RECIPE_ACTION_IDS.includes(step.actionId)) errors.push(`${path}.actionId must reference an approved action ID.`);
      if (!recipe.roles?.includes(step.actor)) errors.push(`${path}.actor must be declared in recipe.roles.`);
      if (step.actionId === 'room.leave') {
        if (step.actor === 'host') errors.push(`${path}.actor cannot be host for room.leave.`);
        if (step.expectedEffect !== 'exit-requested') errors.push(`${path}.expectedEffect must be exit-requested for room.leave.`);
      }
      if (step.actionId === 'room.end') {
        if (step.actor !== 'host') errors.push(`${path}.actor must be host for room.end.`);
        if (step.expectedEffect !== 'server-confirmed') errors.push(`${path}.expectedEffect must be server-confirmed for room.end.`);
        if (recipe.live?.adapterRequired !== true || recipe.live?.failureMode !== 'fail-closed') errors.push('room.end requires recipe.live.adapterRequired true and failureMode fail-closed.');
      }
      if (step.actionId === 'room.reconnect' && (recipe.live?.adapterRequired !== true || recipe.live?.failureMode !== 'fail-closed')) errors.push('room.reconnect requires recipe.live.adapterRequired true and failureMode fail-closed.');
    });
  }
  if (!Array.isArray(recipe.artifacts) || recipe.artifacts.some((artifact) => !RECIPE_TEMPLATE_IDS.includes(artifact.templateId))) errors.push('artifacts must reference approved template IDs.');
  (recipe.capabilities || []).forEach((id) => { try { assertDocumentedCapability(id); } catch (error) { errors.push(error.message); } });
  return Object.freeze({ valid: errors.length === 0, errors: Object.freeze(errors) });
}

export function recipeCapabilityInventory(recipe, context = {}) {
  const report = buildCapabilityReport(recipe?.capabilities || [], context);
  return Object.freeze({
    report,
    sdkActions: Object.freeze([
      { id: 'room.create', export: 'createRoomOnMediaSFU', status: 'installed-sdk' },
      { id: 'room.join', export: 'joinRoomOnMediaSFU', status: 'installed-sdk' },
      { id: 'room.leave', export: 'confirmExit', status: 'installed-sdk' },
      { id: 'media.microphone.toggle', export: 'clickAudio', status: 'installed-sdk' },
      { id: 'media.camera.toggle', export: 'clickVideo', status: 'installed-sdk' },
      { id: 'media.screen.toggle', export: 'clickScreenShare', status: 'installed-sdk' },
    ]),
    adapterActions: Object.freeze([
      { id: 'room.reconnect', export: 'reconnectRoom', status: 'adapter-required' },
      { id: 'room.end', export: 'endRoom', status: 'adapter-required' },
    ]),
    backendGates: Object.freeze(report.capabilities.map((capability) => Object.freeze({ id: capability.id, gates: capability.gates, status: capability.status }))),
  });
}

export function isRecipePublic(recipe) {
  return recipe?.visibility === 'public';
}

export default EXPERIENCE_RECIPES;
