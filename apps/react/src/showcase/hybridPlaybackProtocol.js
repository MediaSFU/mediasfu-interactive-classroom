export const HYBRID_PLAYBACK_PROTOCOL_VERSION = 1;
export const HYBRID_PLAYBACK_MAX_ACTIVE_GUESTS = 2;
export const HYBRID_PLAYBACK_DRIFT_BUDGET_SECONDS = 1.5;

const ACTIONS = Object.freeze(['play', 'pause', 'seek', 'follow-live']);
const TRANSPORTS = Object.freeze(['hls', 'receive-only-webrtc']);

function freeze(value) {
  if (Array.isArray(value)) return Object.freeze(value.map(freeze));
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    Object.values(value).forEach(freeze);
    return Object.freeze(value);
  }
  return value;
}

function finiteSeconds(value) {
  return Number.isFinite(value) && value >= 0 && value <= 14_400;
}

export function createHybridPlaybackProtocolState() {
  return freeze({
    schemaVersion: HYBRID_PLAYBACK_PROTOCOL_VERSION,
    kind: 'mediasfu-hybrid-playback-protocol-lab',
    mode: 'deterministic-local-model',
    activeStage: {
      live: true,
      hostId: 'host',
      guestIds: ['guest-a', 'guest-b'],
      maxGuestSlots: HYBRID_PLAYBACK_MAX_ACTIVE_GUESTS,
      playheadAffectedByCohortCommands: false,
    },
    command: { version: 0, action: 'follow-live', targetProgramSeconds: 120, playing: true },
    passiveViewers: [
      { id: 'hls-viewer-a', transport: 'hls', observedProgramSeconds: 118.2, commandVersion: 0 },
      { id: 'hls-viewer-b', transport: 'hls', observedProgramSeconds: 121.1, commandVersion: 0 },
      { id: 'webrtc-observer', transport: 'receive-only-webrtc', observedProgramSeconds: 120.2, commandVersion: 0 },
    ],
    evidence: [],
  });
}

export function issueHybridPlaybackCommand(state, request) {
  if (!state || state.schemaVersion !== HYBRID_PLAYBACK_PROTOCOL_VERSION || request?.expectedVersion !== state.command.version || !ACTIONS.includes(request?.action)) return null;
  const target = request.action === 'follow-live' ? 120 : request.targetProgramSeconds;
  if (!finiteSeconds(target)) return null;
  const nextVersion = state.command.version + 1;
  const playing = request.action === 'pause' ? false : request.action === 'play' ? true : state.command.playing;
  const passiveViewers = state.passiveViewers.map((viewer) => {
    if (!TRANSPORTS.includes(viewer.transport)) return viewer;
    const driftSeconds = Number((viewer.observedProgramSeconds - target).toFixed(1));
    const needsCorrection = Math.abs(driftSeconds) > HYBRID_PLAYBACK_DRIFT_BUDGET_SECONDS;
    return {
      ...viewer,
      commandVersion: nextVersion,
      driftSeconds,
      correction: needsCorrection ? 'seek-to-authoritative-playhead' : 'none',
      observedProgramSeconds: needsCorrection ? target : viewer.observedProgramSeconds,
    };
  });
  return freeze({
    ...state,
    activeStage: { ...state.activeStage, live: true, playheadAffectedByCohortCommands: false },
    command: { version: nextVersion, action: request.action, targetProgramSeconds: target, playing },
    passiveViewers,
    evidence: [...state.evidence, {
      id: `command-${nextVersion}`,
      commandVersion: nextVersion,
      passiveAcknowledgements: passiveViewers.length,
      correctedViewerIds: passiveViewers.filter((viewer) => viewer.correction !== 'none').map((viewer) => viewer.id),
      activeStageUnaffected: true,
    }],
  });
}

export function validateHybridPlaybackProtocolState(state) {
  return Boolean(
    state
    && state.schemaVersion === HYBRID_PLAYBACK_PROTOCOL_VERSION
    && state.kind === 'mediasfu-hybrid-playback-protocol-lab'
    && state.mode === 'deterministic-local-model'
    && state.activeStage?.live === true
    && state.activeStage?.guestIds?.length <= HYBRID_PLAYBACK_MAX_ACTIVE_GUESTS
    && state.activeStage?.playheadAffectedByCohortCommands === false
    && Number.isInteger(state.command?.version)
    && state.command.version >= 0
    && ACTIONS.includes(state.command.action)
    && finiteSeconds(state.command.targetProgramSeconds)
    && Array.isArray(state.passiveViewers)
    && state.passiveViewers.every((viewer) => TRANSPORTS.includes(viewer.transport) && finiteSeconds(viewer.observedProgramSeconds))
    && Array.isArray(state.evidence)
  );
}
