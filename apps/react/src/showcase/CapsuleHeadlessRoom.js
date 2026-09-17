import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ModernMediasfuGeneric,
  AudioCard,
  MiniCard,
  PreJoinPage,
  VideoCard,
  clickAudio,
  confirmStillHere,
  confirmExit,
  clickScreenShare,
  clickVideo,
  disableParticipantVideo,
  getCurrentParams,
  muteParticipant,
  removeParticipant,
  receiveAllPipedTransports,
  getPipedProducersAlt,
  sendMessage,
  startRecording,
  stopShareScreen,
  stopRecording,
  switchAudio,
  switchVideo,
  updateRecording,
} from 'mediasfu-reactjs';
import {
  getConnectedConsumeSockets,
  getMediaReadiness,
  getRedactedLiveSourceParameters,
  getRedactedMediaEvidence,
  getRedactedTransportEvidence,
  getUsableChatSocket,
} from './capsuleMediaReadiness';

const REMOTE_PARTICIPANT_COLLECTIONS = [
  'participants', 'participantsAll', 'allParticipants', 'members', 'allMembers',
];

function advertisedRemoteProducers(parameters = {}) {
  const member = String(parameters.member || '');
  const seenParticipants = new Set();
  const participants = REMOTE_PARTICIPANT_COLLECTIONS
    .flatMap((key) => (Array.isArray(parameters[key]) ? parameters[key] : []))
    .filter((participant) => {
      if (!participant || typeof participant !== 'object'
        || String(participant.name || '') === member) return false;
      const identity = participant.id || participant.member || participant.name;
      if (!identity || seenParticipants.has(identity)) return false;
      seenParticipants.add(identity);
      return true;
    });
  return participants.flatMap((participant) => [
    { id: participant.videoID, kind: 'video' },
    { id: participant.audioID, kind: 'audio' },
    { id: participant.ScreenID, kind: 'video' },
  ]).concat([{ id: parameters.screenId, kind: 'video' }])
    .filter((producer) => typeof producer.id === 'string'
      && producer.id
      && !producer.id.startsWith('whiteboard-'));
}

/**
 * Retry an advertised remote producer whose first transport reservation never
 * produced a consumer. A failed first attempt remains in
 * `consumingTransports`; leaving it there makes every later SDK discovery pass
 * skip that producer forever. Release only those stale producer reservations,
 * then ask the already-connected consume sockets to rediscover their pipes.
 */
export async function recoverMissingRemoteConsumers(parameters = {}) {
  let live = parameters && typeof parameters === 'object' ? parameters : {};
  try {
    if (typeof live.getUpdatedAllParams === 'function') live = live.getUpdatedAllParams() || live;
  } catch (_) { /* use the last published bag */ }
  // MediaSFU keeps the full room roster in `allMembers` while `participants`
  // can contain only the current page or even only the local learner. Read the
  // same participant collections as the classroom projection; otherwise the
  // UI can know the teacher's producer while recovery incorrectly sees none.
  const advertised = advertisedRemoteProducers(live);
  const consumers = Array.isArray(live.consumerTransports) ? live.consumerTransports : [];
  const consumerWorks = ({ id, kind }) => consumers.some((entry) => {
    const consumer = entry?.consumer;
    const track = consumer?.track;
    if (entry?.producerId !== id || (consumer?.kind || track?.kind) !== kind) return false;
    if (consumer?.closed === true || consumer?.paused === true || track?.readyState !== 'live') return false;
    // Audio can legitimately stay muted during silence. A video track still
    // muted after the recovery grace period has received no first frame.
    return kind !== 'video' || track.muted !== true;
  });
  const missing = [...new Set(advertised.filter((producer) => !consumerWorks(producer))
    .map((producer) => producer.id))];
  if (!missing.length) return { ok: true, attempted: false, missing: [] };

  const sockets = getConnectedConsumeSockets(live);
  if (!sockets.length || live.device?.loaded !== true) {
    return { ok: false, attempted: false, missing };
  }
  const reservations = (Array.isArray(live.consumingTransports) ? live.consumingTransports : [])
    .filter((id) => !missing.includes(id));
  const retainedConsumers = consumers.filter((entry) => !missing.includes(entry?.producerId));
  consumers.filter((entry) => missing.includes(entry?.producerId)).forEach((entry) => {
    try { entry?.consumer?.close?.(); } catch (_) { /* the stale consumer is already unusable */ }
  });
  live.updateConsumingTransports?.(reservations);
  live.updateConsumerTransports?.(retainedConsumers);
  let recoveryParameters;
  const updateRecoveryList = (key, update, publish) => {
    const current = Array.isArray(recoveryParameters?.[key]) ? recoveryParameters[key] : [];
    const next = typeof update === 'function' ? update(current) : update;
    const resolved = Array.isArray(next) ? next : current;
    recoveryParameters[key] = resolved;
    publish?.(resolved);
  };
  recoveryParameters = {
    ...live,
    consumingTransports: reservations,
    consumerTransports: retainedConsumers,
    // The SDK refreshes the parameter bag inside getPipedProducersAlt before
    // it reserves a transport. Returning the original getter here restores
    // the stale reservation that we just released and makes the retry a no-op.
    // Keep a small recovery-local view of these two lists while preserving all
    // other freshly published room fields.
    getUpdatedAllParams: () => {
      let fresh = live;
      try {
        if (typeof live.getUpdatedAllParams === 'function') {
          fresh = live.getUpdatedAllParams() || live;
        }
      } catch (_) { /* use the recovery snapshot */ }
      return {
        ...fresh,
        consumingTransports: recoveryParameters.consumingTransports,
        consumerTransports: recoveryParameters.consumerTransports,
        updateConsumingTransports: recoveryParameters.updateConsumingTransports,
        updateConsumerTransports: recoveryParameters.updateConsumerTransports,
      };
    },
    updateConsumingTransports: (update) => updateRecoveryList(
      'consumingTransports', update, live.updateConsumingTransports,
    ),
    updateConsumerTransports: (update) => updateRecoveryList(
      'consumerTransports', update, live.updateConsumerTransports,
    ),
    getPipedProducersAlt: typeof live.getPipedProducersAlt === 'function'
      ? live.getPipedProducersAlt : getPipedProducersAlt,
  };
  for (const nsock of sockets) {
    // Consume nodes own different pipe subsets. Asking each connected socket
    // is the SDK's normal discovery path; sockets with no matching producer
    // return without creating a transport.
    // eslint-disable-next-line no-await-in-loop
    await receiveAllPipedTransports({
      nsock,
      community: live.community === true,
      parameters: recoveryParameters,
    });
  }
  return { ok: true, attempted: true, missing };
}

function joinClassName(...values) {
  return values.filter(Boolean).join(' ');
}

function localCustomRecordingCanaryEnabled() {
  try {
    return window.location.hostname === 'localhost'
      && new URLSearchParams(window.location.search).get('customRecordingCanary') === '1';
  } catch (_) {
    return false;
  }
}

export function localClassroomTestCameraEnabled(location = typeof window === 'undefined' ? null : window.location) {
  return process.env.NODE_ENV !== 'production'
    && ['localhost', '127.0.0.1'].includes(location?.hostname)
    && new URLSearchParams(location?.search || '').get('classroomTestCamera') === '1';
}

const CUSTOM_RECORDING_CONTROL_STATE_PREFIX = 'mediasfu:custom-recording-control:';
const CUSTOM_RECORDING_ACTIVE_STATE_KEY = `${CUSTOM_RECORDING_CONTROL_STATE_PREFIX}active`;
let activeCustomRecordingControlState = null;

function validCustomRecordingControlState(value) {
  return value && typeof value.started === 'boolean'
    && typeof value.paused === 'boolean' && typeof value.stopped === 'boolean'
    && (value.userRecordingParams === undefined
      || (value.userRecordingParams && typeof value.userRecordingParams === 'object'
        && !Array.isArray(value.userRecordingParams)));
}

function cloneCustomRecordingControlState(state) {
  try {
    return JSON.parse(JSON.stringify(state));
  } catch (_) {
    // Recording parameters are a JSON socket contract. Retaining the live
    // object is still safer than falling back to the SDK's older default bag
    // if an embedding environment supplies a non-serializable extension.
    return { ...state };
  }
}

function readCustomRecordingControlState(roomName, fallback) {
  // React may remount the headless bridge while the SDK applies a recording
  // transition. Module-realm state survives that boundary even when browser
  // storage is unavailable or scoped differently by an embedded host.
  if (validCustomRecordingControlState(activeCustomRecordingControlState)) {
    return activeCustomRecordingControlState;
  }
  if (typeof window === 'undefined') return fallback;
  try {
    // The SDK may briefly publish no room name (or a prior room name) while a
    // recording update remounts the headless boundary. The tab-scoped active
    // key is written on every accepted transition, so it is the canonical
    // continuation state; the room key is only a fallback for older sessions.
    const stored = JSON.parse(window.sessionStorage.getItem(CUSTOM_RECORDING_ACTIVE_STATE_KEY)
      || (roomName && window.sessionStorage.getItem(
        `${CUSTOM_RECORDING_CONTROL_STATE_PREFIX}${roomName}`,
      )));
    if (validCustomRecordingControlState(stored)) {
      return cloneCustomRecordingControlState(stored);
    }
  } catch (_) { /* use the current in-memory state */ }
  return fallback;
}

function writeCustomRecordingControlState(roomName, state) {
  activeCustomRecordingControlState = cloneCustomRecordingControlState(state);
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(activeCustomRecordingControlState);
    if (roomName) window.sessionStorage.setItem(`${CUSTOM_RECORDING_CONTROL_STATE_PREFIX}${roomName}`, serialized);
    window.sessionStorage.setItem(CUSTOM_RECORDING_ACTIVE_STATE_KEY, serialized);
  } catch (_) { /* the in-memory ref still covers an ordinary mount */ }
}

function clearCustomRecordingControlState(roomName) {
  activeCustomRecordingControlState = null;
  if (typeof window === 'undefined') return;
  try {
    if (roomName) window.sessionStorage.removeItem(`${CUSTOM_RECORDING_CONTROL_STATE_PREFIX}${roomName}`);
    window.sessionStorage.removeItem(CUSTOM_RECORDING_ACTIVE_STATE_KEY);
  } catch (_) { /* no persistent browser storage is required */ }
}

// Diagnostics may expose a hostname, never a signaling URL. Socket.IO keeps
// the endpoint in different fields across browser and SDK versions, so inspect
// only those endpoint candidates and apply the same conservative hostname
// shape used for consume-socket evidence.
const SAFE_HOSTNAME_PATTERN = /^(?:[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?|(?:\d{1,3}\.){3}\d{1,3})$/;

function safeSocketHostname(socket) {
  const candidates = [
    socket?.io?.uri,
    socket?.io?.opts?.hostname,
    socket?.io?.opts?.host,
    socket?.io?.engine?.hostname,
    socket?.io?.engine?.transport?.opts?.hostname,
    socket?.uri,
    socket?.url,
    socket?.host,
  ];
  for (const value of candidates) {
    if (typeof value !== 'string' || !value.trim()) continue;
    try {
      const hostname = new URL(value.includes('://') ? value : `https://${value}`).hostname.toLowerCase();
      if (hostname && SAFE_HOSTNAME_PATTERN.test(hostname)) return hostname;
    } catch (_) {
      // A malformed or non-string endpoint is omitted from diagnostics.
    }
  }
  return '';
}

// The SDK can publish a partial parameter bag during later participant/media
// transitions. Keep the last complete bag as the headless boundary and apply
// only defined fields from each publication; otherwise a transient callback
// can erase room readiness or the host's local stream while the room is still
// active.
function mergeSourceParameters(previous, next) {
  if (!next || typeof next !== 'object' || Array.isArray(next)) return previous || {};
  return Object.entries(next).reduce((merged, [key, value]) => {
    if (value !== undefined) merged[key] = value;
    return merged;
  }, { ...(previous || {}) });
}

// Evidence projections are flat records of primitives plus a couple of small
// string arrays. Compare arrays by value so a rebuilt-but-identical array does
// not read as a change.
function sameEvidenceValue(previous, next) {
  if (Array.isArray(previous) || Array.isArray(next)) {
    return Array.isArray(previous) && Array.isArray(next)
      && previous.length === next.length
      && previous.every((value, index) => value === next[index]);
  }
  return previous === next;
}

function hasLiveLocalVideo(parameters = {}) {
  const media = getRedactedMediaEvidence(parameters);
  const transport = getRedactedTransportEvidence(parameters);
  return media.localVideoLive === true || transport.localVideoProducerLive === true;
}

async function hasPositiveVideoRtp(endpoint, direction) {
  if (!endpoint) return false;
  const getStats = typeof endpoint.getStats === 'function'
    ? endpoint.getStats.bind(endpoint)
    : direction === 'outbound' && typeof endpoint.rtpSender?.getStats === 'function'
      ? endpoint.rtpSender.getStats.bind(endpoint.rtpSender)
      : direction === 'inbound' && typeof endpoint.rtpReceiver?.getStats === 'function'
        ? endpoint.rtpReceiver.getStats.bind(endpoint.rtpReceiver)
        : null;
  if (!getStats) return false;
  try {
    const stats = await getStats();
    let positive = false;
    stats?.forEach?.((report) => {
      if (report?.kind !== 'video' && report?.mediaType !== 'video') return;
      if (direction === 'outbound' && report?.type === 'outbound-rtp'
        && (Number(report.packetsSent) > 0 || Number(report.bytesSent) > 0)) positive = true;
      if (direction === 'inbound' && report?.type === 'inbound-rtp'
        && (Number(report.packetsReceived) > 0 || Number(report.bytesReceived) > 0)) positive = true;
    });
    return positive;
  } catch (_) {
    return false;
  }
}

function CapsuleVideoCard(options) {
  return (
    <VideoCard
      {...options}
      customStyle={{ ...options.customStyle, borderRadius: 24, overflow: 'hidden' }}
      containerProps={{
        ...options.containerProps,
        className: joinClassName('cs-sdk-video-card', options.containerProps?.className),
      }}
      infoOverlayProps={{
        ...options.infoOverlayProps,
        className: joinClassName('cs-sdk-media-info', options.infoOverlayProps?.className),
      }}
    />
  );
}

function CapsuleAudioCard(options) {
  return (
    <AudioCard
      {...options}
      customStyle={{ ...options.customStyle, borderRadius: 20 }}
      cardProps={{
        ...options.cardProps,
        className: joinClassName('cs-sdk-audio-card', options.cardProps?.className),
      }}
    />
  );
}

function CapsuleMiniCard(options) {
  return (
    <MiniCard
      {...options}
      roundedImage
      containerProps={{
        ...options.containerProps,
        className: joinClassName('cs-sdk-mini-card', options.containerProps?.className),
      }}
    />
  );
}

// Keep the long-lived SDK transport engine independent from projection and
// evidence renders. Its own state still updates normally; parent/card updates
// must not make React re-evaluate the entire room engine with a newly published
// source-parameter object.
const HeadlessSdkEngine = React.memo(function HeadlessSdkEngine(props) {
  return <ModernMediasfuGeneric {...props} />;
});

/**
 * Headless MediaSFU room. This module is the only place the SDK is imported, and
 * it is loaded lazily so a marketing page that never provisions a room never
 * pulls the SDK into its bundle.
 *
 * `returnUI={false}` mounts logic only: no SDK chrome renders. Room state is
 * pushed out through `updateSourceParameters`, and the capsule's own view draws
 * whatever the scenario needs from it.
 *
 * It also hands the parent a small bound-control surface (mic, camera, chat) so
 * a custom screen can drive real media without importing the SDK itself.
 *
 * Credentials are short-lived and come from the active room authority (the
 * solution-capsule proxy for custom showcases, or a compatibility adapter for
 * older surfaces). They are passed in memory only — never rendered, stored,
 * or put in a URL.
 */
export function CapsuleHeadlessRoom({
  joinOptions,
  credentials,
  joinMediaSFURoom,
  createMediaSFURoom,
  localLink,
  onSourceParameters,
  onControls,
  onRoomAdapterOutcome,
  onControlError,
  onMediaEvidence,
  onAfterExit,
  sourceParameters,
  connectMediaSFU = true,
  allowDeterministicTestVideo = false,
  createDeterministicTestVideo,
  mediaCardVariant = 'default',
}) {
  const renderedReadiness = getMediaReadiness(sourceParameters);
  const renderedMediaEvidence = getRedactedMediaEvidence(sourceParameters);
  const renderedVideoProducer = [sourceParameters?.videoProducer, sourceParameters?.localVideoProducer]
    .find((producer) => producer?.track?.kind === 'video');
  const renderedVideoConsumer = (Array.isArray(sourceParameters?.consumerTransports)
    ? sourceParameters.consumerTransports : [])
    .map((entry) => entry?.consumer)
    .find((consumer) => consumer?.track?.kind === 'video');
  const renderedRosterScreenId = (Array.isArray(sourceParameters?.participants)
    ? sourceParameters.participants : [])
    .find((participant) => participant?.ScreenOn === true && participant?.ScreenID)?.ScreenID || '';
  const renderedScreenId = sourceParameters?.screenId || renderedRosterScreenId;
  const renderedScreenConsumerEntry = (Array.isArray(sourceParameters?.consumerTransports)
    ? sourceParameters.consumerTransports : [])
    .find((entry) => renderedScreenId && entry?.producerId === renderedScreenId);
  const renderedScreenTrack = renderedScreenConsumerEntry?.consumer?.track;
  const renderedRemoteScreen = Array.isArray(sourceParameters?.remoteScreenStream)
    ? sourceParameters.remoteScreenStream[0]
    : sourceParameters?.remoteScreenStream;
  const renderedRemoteScreenTrack = (renderedRemoteScreen?.stream || renderedRemoteScreen)
    ?.getVideoTracks?.()[0];
  const renderedRemoteVideoStreamStates = (Array.isArray(sourceParameters?.allVideoStreams)
    ? sourceParameters.allVideoStreams : []).map((entry) => {
    const stream = entry?.stream || entry;
    const track = stream?.getVideoTracks?.()[0] || stream?.getTracks?.()
      .find((candidate) => candidate?.kind === 'video');
    if (!track) return 'missing';
    return `${track.readyState === 'live' ? 'live' : 'ended'}-${track.muted === true ? 'muted' : 'flowing'}`;
  }).slice(0, 8);
  const sdkBridgeSeedRef = useRef({});
  const paramsRef = useRef(sourceParameters);
  const controlInFlightRef = useRef(0);
  const deferredSourceParametersRef = useRef(null);
  const onSourceParametersRef = useRef(onSourceParameters);
  onSourceParametersRef.current = onSourceParameters;
  // The SDK callback is the only writer of paramsRef. Re-merging the parent's
  // prop during render was both a render-phase side effect and a correctness
  // bug: the parent holds the snapshot this component published earlier, so
  // merging it back let an older bag overwrite fresher SDK values (notably the
  // localStreamVideo/videoProducer captured right after a control settles).
  const onControlErrorRef = useRef(onControlError);
  onControlErrorRef.current = onControlError;
  const onRoomAdapterOutcomeRef = useRef(onRoomAdapterOutcome);
  onRoomAdapterOutcomeRef.current = onRoomAdapterOutcome;
  const onAfterExitRef = useRef(onAfterExit);
  onAfterExitRef.current = onAfterExit;
  const exitPromiseRef = useRef(null);
  const sdkExitConfirmedRef = useRef(false);
  const presenceAcknowledgedRef = useRef(false);
  const rootRef = useRef(null);
  const joinedRef = useRef(false);
  const lastMediaEvidenceRef = useRef(null);
  const lastTransportEvidenceRef = useRef(null);
  const lastPublishedSourceRef = useRef(null);
  const deterministicVideoRef = useRef(null);
  const observedConsumeSocketsRef = useRef(new Map());
  const observedMeetingSocketsRef = useRef(new Map());
  const meetingEndedHandledRef = useRef(false);
  const consumerRecoveryTimersRef = useRef(new Map());
  const consumerRecoveryAttemptsRef = useRef(new Map());
  const [roomAdapterAttempted, setRoomAdapterAttempted] = useState(false);
  const [roomAdapterOutcome, setRoomAdapterOutcome] = useState('not-attempted');
  const [transportEvidence, setTransportEvidence] = useState(() => (
    getRedactedTransportEvidence(sourceParameters)
  ));
  const [passiveSocketEvidence, setPassiveSocketEvidence] = useState(() => ({
    producerAnnouncementCount: 0,
    transportRequestCount: 0,
    consumeRequestCount: 0,
  }));
  const [rtpEvidence, setRtpEvidence] = useState({ localVideoOutbound: false, remoteVideoInbound: false });
  const canaryConfigRef = useRef(null);
  const canaryEventRef = useRef(null);
  const customRecordingControlStateRef = useRef({ started: false, paused: false, stopped: false });
  const [canaryResult, setCanaryResult] = useState('Ready for a local custom recording test.');
  if (getMediaReadiness(sourceParameters).ready) joinedRef.current = true;

  // The SDK removes and disconnects signaling listeners as part of its own
  // meetingEnded handler. A normal named listener registered after the SDK can
  // therefore disappear before it runs. Socket.IO's prependAny hook observes
  // the semantic event before named handlers and lets the embedded shell paint
  // a durable terminal state. The named-listener fallback covers adapters
  // without prependAny.
  useEffect(() => {
    const sockets = [...new Set([
      sourceParameters?.socket,
      sourceParameters?.localSocket,
      paramsRef.current?.socket,
      paramsRef.current?.localSocket,
    ])].filter((socket) => socket && typeof socket.on === 'function');
    for (const socket of sockets) {
      if (observedMeetingSocketsRef.current.has(socket)) continue;
      const finish = () => {
        if (meetingEndedHandledRef.current) return;
        meetingEndedHandledRef.current = true;
        joinedRef.current = false;
        sdkExitConfirmedRef.current = true;
        onAfterExitRef.current?.();
      };
      if (typeof socket.prependAny === 'function') {
        const handler = (event) => { if (event === 'meetingEnded') finish(); };
        socket.prependAny(handler);
        observedMeetingSocketsRef.current.set(socket, { kind: 'any', handler });
      } else {
        socket.on('meetingEnded', finish);
        observedMeetingSocketsRef.current.set(socket, { kind: 'named', handler: finish });
      }
    }
  }, [sourceParameters]);

  useEffect(() => () => {
    for (const [socket, observed] of observedMeetingSocketsRef.current.entries()) {
      if (observed.kind === 'any') socket.offAny?.(observed.handler);
      else socket.off?.('meetingEnded', observed.handler);
    }
    observedMeetingSocketsRef.current.clear();
  }, []);

  /**
   * Publish every SDK snapshot the bridge receives.
   *
   * `getAllParams()` reads ref-backed state (`allVideoStreams.current`,
   * `localStreamVideo.current`, …) that the SDK *reassigns* rather than mutates,
   * so a held snapshot goes stale the moment a producer or consumer changes.
   * Both working references therefore accept whatever the SDK hands them:
   * SpaceDetails.tsx does `sourceParameters.current = params` and the React
   * Native handoff does `setSourceParameters(nextParameters)`.
   *
   * The previous deep structural comparison suppressed those publications. Its
   * `seen` set was shared across the whole walk, so the second occurrence of
   * any object reachable twice — streams live in both `allVideoStreams` and
   * `oldAllStreams`, participants in `participants`, `filteredParticipants`
   * and `ref_participants` — collapsed to a bare identity that could never
   * show an in-place change. The custom surface simply stopped updating.
   *
   * The SDK builds a fresh object for every publication, so guarding on the
   * input's identity is enough to keep a repeated republish (the evidence
   * poll re-handing the same bag) from looping.
   */
  const publishSourceParameters = useCallback((parameters, { force = false } = {}) => {
    if (!force && parameters && lastPublishedSourceRef.current === parameters) return false;
    lastPublishedSourceRef.current = parameters;
    onSourceParametersRef.current?.(getRedactedLiveSourceParameters(parameters || {}));
    return true;
  }, []);

  const handleSdkSourceParameters = useCallback((nextParameters) => {
    const published = typeof nextParameters === 'function'
      ? nextParameters(paramsRef.current || {})
      : nextParameters;
    const parameters = mergeSourceParameters(paramsRef.current, published);
    if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) return;
    paramsRef.current = parameters;
    // Joining is monotonic for the lifetime of this bridge. MediaSFU can
    // briefly rebuild its device/transports after a successful join (for
    // example while starting screen capture); that transient snapshot must
    // not make already-authorized controls look like pre-join controls.
    if (getMediaReadiness(parameters).ready) joinedRef.current = true;
    if (controlInFlightRef.current > 0) {
      deferredSourceParametersRef.current = parameters;
      return;
    }
    publishSourceParameters(parameters);
  }, [publishSourceParameters]);

  const handleSdkMediaChanged = useCallback((event) => {
    if (event?.parameters) handleSdkSourceParameters(event.parameters);
  }, [handleSdkSourceParameters]);

  const invokeJoinMediaSFURoom = useCallback(async (options) => {
    setRoomAdapterAttempted(true);
    setRoomAdapterOutcome('pending');
    try {
      const response = await joinMediaSFURoom(options);
      const failureCode = /^[A-Za-z0-9_-]{1,64}$/.test(response?.data?.code || '')
        ? response.data.code.toLowerCase().replaceAll('_', '-')
        : 'unknown';
      setRoomAdapterOutcome(response?.success === true ? 'succeeded' : `failed-${failureCode}`);
      onRoomAdapterOutcomeRef.current?.({
        success: response?.success === true,
        code: typeof response?.data?.code === 'string' ? response.data.code : '',
      });
      return response;
    } catch (error) {
      setRoomAdapterOutcome('failed');
      onRoomAdapterOutcomeRef.current?.({ success: false, code: 'PARTICIPANT_NETWORK_ERROR' });
      throw error;
    }
  }, [joinMediaSFURoom]);

  const invokeCreateMediaSFURoom = useCallback(async (options) => {
    setRoomAdapterAttempted(true);
    setRoomAdapterOutcome('pending');
    try {
      const response = await createMediaSFURoom(options);
      const failureCode = /^[a-z0-9-]{1,48}$/.test(response?.data?.code || '')
        ? response.data.code
        : 'unknown';
      setRoomAdapterOutcome(response?.success === true ? 'succeeded' : `failed-${failureCode}`);
      return response;
    } catch (error) {
      setRoomAdapterOutcome('failed');
      throw error;
    }
  }, [createMediaSFURoom]);

  useEffect(() => {
    for (const socket of getConnectedConsumeSockets(sourceParameters)) {
      if (observedConsumeSocketsRef.current.has(socket)) continue;
      const incoming = (eventName) => {
        if (!['new-pipe-producer', 'new-producer'].includes(eventName)) return;
        setPassiveSocketEvidence((current) => ({
          ...current,
          producerAnnouncementCount: Math.min(100, current.producerAnnouncementCount + 1),
        }));
      };
      const outgoing = (eventName) => {
        if (!['createWebRtcTransport', 'consume'].includes(eventName)) return;
        setPassiveSocketEvidence((current) => ({
          ...current,
          transportRequestCount: eventName === 'createWebRtcTransport'
            ? Math.min(100, current.transportRequestCount + 1)
            : current.transportRequestCount,
          consumeRequestCount: eventName === 'consume'
            ? Math.min(100, current.consumeRequestCount + 1)
            : current.consumeRequestCount,
        }));
      };
      socket.onAny?.(incoming);
      socket.onAnyOutgoing?.(outgoing);
      observedConsumeSocketsRef.current.set(socket, { incoming, outgoing });
    }
  }, [sourceParameters]);

  useEffect(() => () => {
    for (const [socket, handlers] of observedConsumeSocketsRef.current.entries()) {
      socket.offAny?.(handlers.incoming);
      socket.offAnyOutgoing?.(handlers.outgoing);
    }
    observedConsumeSocketsRef.current.clear();
  }, []);

  useEffect(() => {
    if (!renderedReadiness.ready) return undefined;
    const advertised = advertisedRemoteProducers(sourceParameters);
    const consumers = Array.isArray(sourceParameters?.consumerTransports)
      ? sourceParameters.consumerTransports : [];
    const missing = [...new Set(advertised.filter(({ id, kind }) => !consumers.some((entry) => {
      const consumer = entry?.consumer;
      const track = consumer?.track;
      return entry?.producerId === id
        && (consumer?.kind || track?.kind) === kind
        && consumer?.closed !== true
        && consumer?.paused !== true
        && track?.readyState === 'live'
        && (kind !== 'video' || track.muted !== true);
    })).map((producer) => producer.id))].sort();
    if (!missing.length) return undefined;
    const key = missing.join('|');
    if (consumerRecoveryTimersRef.current.has(key)) return undefined;
    const recover = async () => {
      const attempt = (consumerRecoveryAttemptsRef.current.get(key) || 0) + 1;
      consumerRecoveryAttemptsRef.current.set(key, attempt);
      try {
        const outcome = await recoverMissingRemoteConsumers(paramsRef.current || sourceParameters);
        if (outcome.attempted) {
          let refreshed = paramsRef.current || sourceParameters;
          try {
            if (typeof refreshed?.getUpdatedAllParams === 'function') {
              refreshed = refreshed.getUpdatedAllParams() || refreshed;
            }
          } catch (_) { /* publish the last bag */ }
          paramsRef.current = mergeSourceParameters(paramsRef.current, refreshed);
          publishSourceParameters(paramsRef.current, { force: true });
        }
        if (outcome.missing?.length && attempt < 3) {
          const retry = window.setTimeout(recover, 8000);
          consumerRecoveryTimersRef.current.set(key, retry);
        } else {
          consumerRecoveryTimersRef.current.delete(key);
          consumerRecoveryAttemptsRef.current.delete(key);
        }
      } catch (error) {
        consumerRecoveryTimersRef.current.delete(key);
        onControlErrorRef.current?.(error?.message || 'Remote media recovery failed.');
      }
    };
    const timer = window.setTimeout(recover, 8000);
    consumerRecoveryTimersRef.current.set(key, timer);
    return undefined;
  }, [publishSourceParameters, renderedReadiness.ready, sourceParameters]);

  useEffect(() => () => {
    for (const timer of consumerRecoveryTimersRef.current.values()) {
      if (timer) window.clearTimeout(timer);
    }
    consumerRecoveryTimersRef.current.clear();
    consumerRecoveryAttemptsRef.current.clear();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const probeRtp = async () => {
      const [localVideoOutbound, remoteVideoInbound] = await Promise.all([
        hasPositiveVideoRtp(renderedVideoProducer, 'outbound'),
        hasPositiveVideoRtp(renderedVideoConsumer, 'inbound'),
      ]);
      if (!cancelled) setRtpEvidence({ localVideoOutbound, remoteVideoInbound });
    };
    void probeRtp();
    if (!renderedReadiness.ready) return () => { cancelled = true; };
    const interval = window.setInterval(() => { void probeRtp(); }, 1000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [renderedReadiness.ready, renderedVideoConsumer, renderedVideoProducer]);

  /**
   * Use the latest complete bag already delivered by updateSourceParameters.
   *
   * ModernMediasfuGeneric's `getUpdatedAllParams()` is not a pure getter: it
   * synchronously calls updateSourceParameters again. Invoking it from a React
   * control event re-enters the parent update path and can lock the browser
   * before getUserMedia yields. The ref is refreshed on every SDK callback and
   * is therefore the correct external/headless boundary.
   */
  const resolveParams = () => paramsRef.current || {};
  /* Failures are reported, never swallowed: a control that silently does
     nothing is far harder to diagnose than one that says why. */
  const runControl = useCallback(async (methodName, fallbackMethod, extra) => {
    const parameters = resolveParams();
    const readiness = getMediaReadiness(parameters);
    if (!readiness.ready && !joinedRef.current) {
      onControlErrorRef.current?.(readiness.reason);
      return { ok: false, error: readiness.reason };
    }
    try {
      const method = typeof parameters?.[methodName] === 'function'
        ? parameters[methodName]
        : fallbackMethod;
      if (typeof method !== 'function') {
        throw new Error(`The SDK ${methodName} control is unavailable.`);
      }
      controlInFlightRef.current += 1;
      await method({ ...(extra || {}), parameters });

      // MediaSFU's media controls update refs such as localStreamVideo and
      // videoProducer after the control promise starts. The initial
      // getUpdatedAllParams() call inside clickVideo therefore cannot carry
      // those newly-created values back to a returnUI=false consumer. Refresh
      // a bounded number of times after the control settles, while the
      // boundary is still marked in-flight. The SDK callback is deferred by
      // handleSdkSourceParameters and flushed by finally below, so this does
      // not re-enter the parent render path or create a callback loop.
      if (typeof parameters?.getUpdatedAllParams === 'function') {
        // React state/ref updates inside streamSuccessVideo can land just
        // after clickVideo resolves. Give the SDK a few microtask turns to
        // expose localStreamVideo/videoProducer, but never poll from render or
        // leave an unbounded timer alive.
        for (let attempt = 0; attempt < 4; attempt += 1) {
          try {
            const refreshed = parameters.getUpdatedAllParams();
            const merged = mergeSourceParameters(paramsRef.current, refreshed);
            paramsRef.current = merged;
            deferredSourceParametersRef.current = merged;
            if (hasLiveLocalVideo(merged) || attempt === 3) break;
          } catch (_) {
            break;
          }
          await Promise.resolve();
        }
      }
      return { ok: true };
    } catch (error) {
      const reason = error?.message || 'The media control failed.';
      onControlErrorRef.current?.(reason);
      return { ok: false, error: reason };
    } finally {
      controlInFlightRef.current = Math.max(0, controlInFlightRef.current - 1);
      if (controlInFlightRef.current === 0 && deferredSourceParametersRef.current) {
        const deferred = deferredSourceParametersRef.current;
        deferredSourceParametersRef.current = null;
        paramsRef.current = mergeSourceParameters(paramsRef.current, deferred);
        publishSourceParameters(paramsRef.current);
      }
    }
  }, [publishSourceParameters]);

  const toggleMic = useCallback(() => runControl('clickAudio', clickAudio), [runControl]);
  const toggleCamera = useCallback(() => runControl('clickVideo', clickVideo), [runControl]);
  const toggleScreenShare = useCallback(() => {
    const localShare = resolveParams()?.localStreamScreen;
    const hasLiveLocalShare = Boolean(localShare?.getVideoTracks?.()
      .some((track) => track?.readyState === 'live'));
    // `clickScreenShare` branches on the snapshot's `screenAlreadyOn` flag.
    // In returnUI=false rooms the live local stream can arrive a publication
    // before that boolean, so pressing "Stop sharing" called the start branch
    // and left the screen pinned to both classroom stages. The stream is the
    // authoritative local ownership proof; use the SDK's explicit teardown in
    // that case and keep the ordinary toggle for starting/remote state.
    return hasLiveLocalShare
      ? runControl('stopShareScreen', stopShareScreen)
      : runControl('clickScreenShare', clickScreenShare);
  }, [runControl]);
  const publishDeterministicVideo = useCallback(async () => {
    if (!allowDeterministicTestVideo && !localClassroomTestCameraEnabled()) {
      return { ok: false, error: 'The deterministic video source is not enabled.' };
    }
    if (deterministicVideoRef.current) return { ok: true, reused: true };
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
    if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
      return { ok: false, error: 'Browser media capture is unavailable.' };
    }

    let source;
    try {
      source = typeof createDeterministicTestVideo === 'function'
        ? createDeterministicTestVideo()
        : (() => {
          const canvas = document.createElement('canvas');
          canvas.width = 640;
          canvas.height = 360;
          const context = canvas.getContext('2d');
          if (!context || typeof canvas.captureStream !== 'function') {
            throw new Error('Canvas video capture is unavailable.');
          }
          let frame = 0;
          const draw = () => {
            frame += 1;
            context.fillStyle = '#07111f';
            context.fillRect(0, 0, canvas.width, canvas.height);
            for (let row = 0; row < 12; row += 1) {
              for (let column = 0; column < 20; column += 1) {
                const hue = (frame * 7 + row * 19 + column * 13) % 360;
                context.fillStyle = `hsl(${hue} 72% 42%)`;
                context.fillRect(column * 32, row * 30, 32, 30);
              }
            }
            context.fillStyle = 'rgba(7, 17, 31, 0.82)';
            context.fillRect(24, 78, canvas.width - 48, 170);
            context.fillStyle = '#38bdf8';
            context.fillRect(28, 28, canvas.width - 56, 8);
            context.fillStyle = '#f8fafc';
            context.font = '600 34px system-ui, sans-serif';
            context.fillText('MediaSFU member HLS canary', 42, 142);
            context.fillStyle = '#94a3b8';
            context.font = '24px system-ui, sans-serif';
            context.fillText('Ordinary room member - deterministic video', 42, 194);
            context.fillStyle = '#22c55e';
            context.fillRect(42, 224, 18 + ((frame * 17) % 500), 18);
          };
          draw();
          const interval = window.setInterval(draw, 100);
          const stream = canvas.captureStream(15);
          return {
            stream,
            stop: () => {
              window.clearInterval(interval);
              stream.getTracks().forEach((track) => track.stop());
            },
          };
        })();
      if (!source?.stream || typeof source.stream.getVideoTracks !== 'function'
        || source.stream.getVideoTracks().length !== 1) {
        throw new Error('The deterministic video source is invalid.');
      }
      const original = mediaDevices.getUserMedia;
      mediaDevices.getUserMedia = async (constraints) => (
        constraints?.video ? source.stream : original.call(mediaDevices, constraints)
      );
      try {
        const result = await runControl('clickVideo', clickVideo);
        if (!result.ok) {
          source.stop?.();
          return result;
        }
        // The SDK may attach localStreamVideo/videoProducer in place while the
        // camera control is settling without calling updateSourceParameters.
        // Publish the current redacted bag at this control boundary so a
        // custom surface can render the live source immediately; the evidence
        // interval remains a fallback for later SDK mutations.
        publishSourceParameters(paramsRef.current || {});
        deterministicVideoRef.current = source;
        return { ok: true };
      } finally {
        mediaDevices.getUserMedia = original;
      }
    } catch (error) {
      source?.stop?.();
      const reason = error?.message || 'Unable to publish deterministic video.';
      onControlErrorRef.current?.(reason);
      return { ok: false, error: reason };
    }
  }, [allowDeterministicTestVideo, createDeterministicTestVideo, publishSourceParameters, runControl]);
  /**
   * Host moderation, handed out with the other controls so a surface can quiet
   * or remove somebody without importing the SDK itself. The pages that render
   * those surfaces must stay free of it — this module is the only place the SDK
   * is imported, and a test guards that.
   */
  const moderateParticipant = useCallback(async (helper, { name, id } = {}) => {
    const parameters = resolveParams();
    if (!parameters?.socket || !name) return { ok: false, error: 'The room is not ready.' };
    try {
      return await helper({ parameters, name, id: id || '' });
    } catch (error) {
      return { ok: false, error: error?.message || 'That could not be applied.' };
    }
  }, []);

  const selectMic = useCallback((deviceId) => runControl('switchAudio', switchAudio, { audioPreference: deviceId }), [runControl]);
  const selectCamera = useCallback((deviceId) => runControl('switchVideo', switchVideo, { videoPreference: deviceId }), [runControl]);

  const runRecordingControl = useCallback(async (methodName, overrides = {}) => {
    const publishedParameters = resolveParams();
    // Recording cadence flags (`canPauseResume`, `isTimerRunning`, elapsed
    // time) are updated by delayed SDK timers without publishing a new
    // returned-UI bag. Read the SDK's live ref at the moment of every control
    // so a headless/remounted surface does not keep the stale post-resume
    // `canPauseResume:false` value and reject a valid stop indefinitely.
    let parameters = publishedParameters;
    if (typeof publishedParameters?.getCurrentParams === 'function') {
      try {
        parameters = mergeSourceParameters(
          publishedParameters,
          publishedParameters.getCurrentParams(),
        );
      } catch (_) { /* retain the last complete published bag */ }
    }
    const readiness = getMediaReadiness(parameters);
    if (!readiness.ready) return { ok: false, error: readiness.reason };
    const method = parameters?.[methodName] || {
      startRecording,
      stopRecording,
      updateRecording,
    }[methodName];
    if (typeof method !== 'function') {
      return { ok: false, error: `The SDK ${methodName} control is unavailable.` };
    }
    try {
      let reportedReason = '';
      let reportedType = '';
      const showAlert = (details = {}) => {
        reportedReason = String(details?.message || details || '').trim();
        reportedType = String(details?.type || '').toLowerCase();
        parameters?.showAlert?.(details);
      };
      const controlParameters = { ...parameters, ...overrides, showAlert };
      // Some SDK recording helpers re-read the parameter bag mid-operation.
      // Keep that read pure and preserve this headless control's explicit
      // overrides/error surface instead of falling back to a stale published
      // getter with the returned UI's modal state.
      if (typeof parameters?.getCurrentParams === 'function') {
        controlParameters.getUpdatedAllParams = () => ({
          ...parameters.getCurrentParams(),
          ...overrides,
          showAlert,
        });
      }
      const result = await method({ parameters: controlParameters });
      // Recording flags are ref-backed inside MediaSFU. Unlike the room's
      // validated publication, pause/resume does not itself republish a fresh
      // headless bag. Refresh from the SDK's pure getter after each accepted
      // control so the next `updateRecording` call sees pause vs resume
      // correctly and scene events remain active after resume.
      const getCurrentParams = parameters?.getCurrentParams;
      if (typeof getCurrentParams === 'function') {
        const refreshed = getCurrentParams();
        const merged = mergeSourceParameters(paramsRef.current, refreshed);
        paramsRef.current = merged;
        publishSourceParameters(merged, { force: true });
      }
      return result === false || reportedType === 'danger'
        ? { ok: false, error: reportedReason || `The SDK ${methodName} control was rejected.` }
        : { ok: true, result };
    } catch (error) {
      const reason = error?.message || `The SDK ${methodName} control failed.`;
      onControlErrorRef.current?.(reason);
      return { ok: false, error: reason };
    }
  }, [publishSourceParameters]);

  const startCustomRecording = useCallback(async (customUiRecording) => {
    const parameters = resolveParams();
    const current = parameters.userRecordingParams || {};
    const userRecordingParams = {
      ...current,
      mainSpecs: {
        mediaOptions: 'video',
        audioOptions: 'all',
        videoOptions: 'all',
        videoType: 'fullDisplay',
        videoOptimized: false,
        recordingDisplayType: 'media',
        addHLS: false,
        ...(current.mainSpecs || {}),
      },
      dispSpecs: {
        nameTags: true,
        backgroundColor: '#000000',
        nameTagsColor: '#ffffff',
        orientationVideo: 'landscape',
        ...(current.dispSpecs || {}),
        orientationVideo: parameters.recordingPreferredOrientation || 'landscape',
      },
      textSpecs: {
        addText: false,
        customText: 'MediaSFU custom recording',
        customTextPosition: 'top',
        customTextColor: '#ffffff',
        ...(current.textSpecs || {}),
      },
      customUiRecording,
    };
    const result = await runRecordingControl('startRecording', {
      confirmedToRecord: true,
      userRecordingParams,
    });
    if (result?.ok) {
      // startRecording consumes the override but does not update the SDK's
      // userRecordingParams ref. Persist the exact accepted socket contract so
      // resume cannot regress to the SDK default (which may omit textSpecs),
      // including across a React remount.
      const nextState = {
        started: true,
        paused: false,
        stopped: false,
        changedAtMs: Date.now(),
        userRecordingParams,
      };
      customRecordingControlStateRef.current = nextState;
      writeCustomRecordingControlState(parameters.roomName, nextState);
    }
    return result;
  }, [runRecordingControl]);

  const pauseOrResumeRecording = useCallback(async () => {
    // The standard returned UI sets this when the user confirms its modal.
    // This headless control is itself the explicit confirmation surface.
    const roomName = resolveParams().roomName;
    const state = readCustomRecordingControlState(
      roomName,
      customRecordingControlStateRef.current,
    );
    const result = await runRecordingControl('updateRecording', {
      confirmedToRecord: true,
      recordStarted: state.started,
      recordPaused: state.paused,
      recordStopped: state.stopped,
      userRecordingParams: state.userRecordingParams || resolveParams().userRecordingParams,
    });
    if (result?.ok) {
      const nextState = { ...state, paused: !state.paused, changedAtMs: Date.now() };
      customRecordingControlStateRef.current = nextState;
      writeCustomRecordingControlState(roomName, nextState);
    }
    return {
      ...result,
      controlStateVersion: 'remount-safe-v3-module-active',
      transition: state.paused ? 'resume' : 'pause',
      paused: result?.ok ? !state.paused : state.paused,
    };
  }, [runRecordingControl]);
  const stopCustomRecording = useCallback(async () => {
    const roomName = resolveParams().roomName;
    const state = readCustomRecordingControlState(
      roomName,
      customRecordingControlStateRef.current,
    );
    const parameters = resolveParams();
    const recordChangeMs = Number(parameters.recordChangeSeconds);
    const requiredCadenceMs = Number.isFinite(recordChangeMs) && recordChangeMs > 0
      ? recordChangeMs : 15000;
    const cadenceReady = Number.isFinite(Number(state.changedAtMs))
      && Date.now() - Number(state.changedAtMs) >= requiredCadenceMs;
    const result = await runRecordingControl('stopRecording', {
      recordStarted: state.started,
      recordPaused: state.paused,
      recordStopped: state.stopped,
      userRecordingParams: state.userRecordingParams || parameters.userRecordingParams,
      // A returned-UI remount can orphan the SDK timeout that flips these
      // ref-backed flags. Reconcile them only after the exact configured wall
      // cadence; the server independently enforces the same stop boundary.
      ...(cadenceReady && !state.paused
        ? { isTimerRunning: true, canPauseResume: true }
        : {}),
    });
    if (result?.ok) {
      customRecordingControlStateRef.current = { ...state, stopped: true };
      clearCustomRecordingControlState(roomName);
    }
    return result;
  }, [runRecordingControl]);

  const emitCustomRecordingSceneEvent = useCallback(async (event) => {
    const parameters = resolveParams();
    const expectedKeys = ['clientAtMs', 'idempotencyKey', 'mutations', 'sequence'];
    const actualKeys = event && typeof event === 'object' && !Array.isArray(event)
      ? Object.keys(event).sort() : [];
    if (actualKeys.length !== expectedKeys.length
      || actualKeys.some((key, index) => key !== expectedKeys[index])) {
      return { ok: false, error: 'The scene event does not match the exact client contract.' };
    }
    // Scene events are admitted by the producing media node, so they must use
    // the room's primary media socket. `localSocket` may be the controller
    // connection and therefore does not own the media-node peer.
    const socket = parameters?.socket?.connected === true
      ? parameters.socket : parameters?.localSocket;
    if (!socket || typeof socket.emit !== 'function' || !parameters?.roomName) {
      return { ok: false, error: 'The recording scene connection is unavailable.' };
    }
    return new Promise((resolve) => {
      socket.emit('customUiRecordingSceneEvent', {
        roomName: parameters.roomName,
        ...event,
      }, (response = {}) => resolve(response.accepted === true
        ? { ok: true, response }
        : { ok: false, error: response.errorCode || 'The scene event was rejected.' }));
    });
  }, []);

  const leaveOrEnd = useCallback(async () => {
    if (exitPromiseRef.current) return exitPromiseRef.current;

    const exitPromise = (async () => {
      const parameters = resolveParams();
      if (!sdkExitConfirmedRef.current) {
        const socket = parameters?.socket;
        if (!socket || typeof socket.emit !== 'function' || !parameters?.member || !parameters?.roomName) {
          throw new Error('Room exit is unavailable until the signaling connection is ready.');
        }
        await confirmExit({
          socket,
          localSocket: parameters.localSocket,
          member: parameters.member,
          roomName: parameters.roomName,
          ban: false,
        });
        sdkExitConfirmedRef.current = true;
      }
      try {
        const afterExit = typeof onAfterExitRef.current === 'function'
          ? await onAfterExitRef.current(parameters)
          : undefined;
        return afterExit === undefined ? { ok: true } : { ok: true, afterExit };
      } catch (error) {
        throw error;
      }
    })()
      .catch((error) => {
        const reason = error?.message || 'The room exit request failed.';
        onControlErrorRef.current?.(reason);
        return { ok: false, error: reason };
      });

    exitPromiseRef.current = exitPromise;
    const result = await exitPromise;
    if (!result.ok) exitPromiseRef.current = null;
    return result;
  }, []);

  const sendChat = useCallback((message) => {
    const parameters = resolveParams();
    const socket = getUsableChatSocket(parameters);
    if (!message || !socket || !parameters?.roomName) return Promise.resolve();
    return sendMessage({
      member: parameters.member,
      islevel: parameters.islevel,
      showAlert: parameters.showAlert,
      coHostResponsibility: parameters.coHostResponsibility || [],
      coHost: parameters.coHost || '',
      chatSetting: parameters.chatSetting,
      message,
      roomName: parameters.roomName,
      messagesLength: (parameters.messages || []).length,
      receivers: [],
      group: true,
      sender: parameters.member,
      socket,
    });
  }, []);

  useEffect(() => {
    const controls = {
      toggleMic,
      toggleCamera,
      toggleScreenShare,
      publishDeterministicVideo,
      selectMic,
      selectCamera,
      muteParticipant: (options) => moderateParticipant(muteParticipant, options),
      disableParticipantVideo: (options) => moderateParticipant(disableParticipantVideo, options),
      removeParticipant: (options) => moderateParticipant(removeParticipant, options),
      sendChat,
      startCustomRecording,
      pauseOrResumeRecording,
      stopCustomRecording,
      emitCustomRecordingSceneEvent,
      leaveOrEnd,
    };
    onControls?.(controls);
    let exposeCanary = false;
    exposeCanary = localCustomRecordingCanaryEnabled();
    const canaryCommandEvent = 'mediasfu:custom-recording-canary-command';
    const canaryResultEvent = 'mediasfu:custom-recording-canary-result';
    const allowedCanaryCommands = new Set([
      'emitCustomRecordingSceneEvent',
      'pauseOrResumeRecording',
      'startCustomRecording',
      'stopCustomRecording',
    ]);
    const handleCanaryCommand = async (event) => {
      const requestId = event?.detail?.requestId;
      const command = event?.detail?.command;
      if (typeof requestId !== 'string' || !allowedCanaryCommands.has(command)) return;
      let result;
      try {
        result = await controls[command](event.detail.payload);
      } catch (error) {
        result = { ok: false, error: error?.message || 'The canary command failed.' };
      }
      document.dispatchEvent(new CustomEvent(canaryResultEvent, {
        detail: { requestId, result },
      }));
    };
    if (exposeCanary) {
      window.__MEDIASFU_CUSTOM_RECORDING_CANARY__ = controls;
      document.documentElement.setAttribute('data-custom-recording-canary', 'ready');
      document.addEventListener(canaryCommandEvent, handleCanaryCommand);
    }
    return () => {
      if (exposeCanary && window.__MEDIASFU_CUSTOM_RECORDING_CANARY__ === controls) {
        delete window.__MEDIASFU_CUSTOM_RECORDING_CANARY__;
      }
      if (exposeCanary) {
        document.removeEventListener(canaryCommandEvent, handleCanaryCommand);
        document.documentElement.removeAttribute('data-custom-recording-canary');
      }
    };
  }, [
    leaveOrEnd,
    onControls,
    selectCamera,
    selectMic,
    sendChat,
    toggleCamera,
    toggleMic,
    toggleScreenShare,
    publishDeterministicVideo,
    startCustomRecording,
    pauseOrResumeRecording,
    stopCustomRecording,
    emitCustomRecordingSceneEvent,
  ]);

  useEffect(() => {
    const publishEvidence = () => {
      // Never call the SDK's getUpdatedAllParams() from an external polling
      // loop. In this SDK it republishes through updateSourceParameters, which
      // would synchronously redraw this parent and re-enter the same poll.
      // The callback above keeps this ref current; SDK arrays mutated in place
      // remain observable between callback publications.
      // The SDK publishes the source bag once when validation settles, while
      // modal flags such as `isConfirmHereModalVisible` continue changing in
      // refs afterwards. Read through its pure getter so the invisible
      // headless presence prompt cannot expire against a stale snapshot.
      const parameters = getCurrentParams({ parameters: paramsRef.current || {} });
      // `returnUI={false}` also hides MediaSFU's "still there?" modal. Leaving
      // that invisible countdown unanswered disconnects a healthy headless
      // host during longer classes. Acknowledge each SDK presence request once
      // at this logic boundary; the next false -> true transition is a new
      // request and may be acknowledged independently.
      const presencePending = parameters.isConfirmHereModalVisible === true;
      if (!presencePending) {
        presenceAcknowledgedRef.current = false;
      } else if (!presenceAcknowledgedRef.current) {
        presenceAcknowledgedRef.current = true;
        try {
          const outcome = confirmStillHere({ parameters });
          if (outcome?.ok !== true) {
            onControlErrorRef.current?.(outcome?.error || 'The classroom presence check could not be confirmed.');
          }
        } catch (error) {
          onControlErrorRef.current?.(error?.message || 'The classroom presence check could not be confirmed.');
        }
      }
      const nextEvidence = getRedactedMediaEvidence(parameters);
      const previousEvidence = lastMediaEvidenceRef.current;
      const unchanged = previousEvidence
        && Object.keys(nextEvidence).every((key) => previousEvidence[key] === nextEvidence[key]);
      const nextTransportEvidence = getRedactedTransportEvidence(parameters);
      const previousTransportEvidence = lastTransportEvidenceRef.current;
      // `consumerEndpointHosts` is a freshly built array on every call, so a
      // plain `===` per key reported "changed" forever. That kept republishing
      // the bag, which re-rendered the parent, which handed this component a new
      // sourceParameters object, which re-ran this effect — an unbounded loop.
      const transportUnchanged = previousTransportEvidence
        && Object.keys(nextTransportEvidence).every((key) => (
          sameEvidenceValue(previousTransportEvidence[key], nextTransportEvidence[key])
        ));
      if (!unchanged) {
        lastMediaEvidenceRef.current = nextEvidence;
        onMediaEvidence?.(nextEvidence);
      }
      if (!transportUnchanged) {
        lastTransportEvidenceRef.current = nextTransportEvidence;
        setTransportEvidence(nextTransportEvidence);
      }
      // Some MediaSFU state transitions mutate the live parameter bag (for
      // example, assigning localStreamVideo/allVideoStreams) without calling
      // updateSourceParameters again. The evidence poll sees those changes,
      // but the custom surface would otherwise keep the parent's older
      // snapshot and remain on its placeholder. Republish the already-held,
      // redacted bag when either liveness projection changes. Never call
      // getUpdatedAllParams here: that helper republishes synchronously and
      // would re-enter this boundary. A control in flight gets the same
      // deferred treatment as an SDK callback.
      if (previousEvidence && (!unchanged || (previousTransportEvidence && !transportUnchanged))) {
        if (controlInFlightRef.current > 0) {
          deferredSourceParametersRef.current = parameters;
        } else {
          // This is the same object the SDK last handed over, so the publish
          // guard's identity check would drop it. The evidence projection just
          // proved the bag changed underneath us, so force it through.
          publishSourceParameters(parameters, { force: true });
        }
      }
    };
    publishEvidence();
    if (!renderedReadiness.ready) return undefined;
    const interval = window.setInterval(publishEvidence, 500);
    return () => window.clearInterval(interval);
    // `sourceParameters` is deliberately not a dependency. This effect reads
    // `paramsRef.current` (the SDK's own latest bag), never the prop, and the
    // prop is the object this component just published upward — so depending on
    // it made every publish re-arm the poll, which republished, which produced a
    // new prop. The interval is the intended cadence; the mount pass covers the
    // rest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onMediaEvidence, publishSourceParameters, renderedReadiness.ready]);

  useEffect(() => () => {
    deterministicVideoRef.current?.stop?.();
    deterministicVideoRef.current = null;
    if (!joinedRef.current) return;
    onControlErrorRef.current = null;
    void leaveOrEnd().finally(() => {
      onAfterExitRef.current = null;
    });
  }, [leaveOrEnd]);

  const runCanaryPanelAction = async (command, payloadRef) => {
    const controls = {
      emitCustomRecordingSceneEvent,
      pauseOrResumeRecording,
      startCustomRecording,
      stopCustomRecording,
    };
    try {
      const raw = payloadRef?.current?.value;
      const payload = raw ? JSON.parse(raw) : undefined;
      const result = await controls[command](payload);
      setCanaryResult(JSON.stringify(result));
    } catch (error) {
      setCanaryResult(JSON.stringify({ ok: false, error: error?.message || 'Canary action failed.' }));
    }
  };

  return (
    <>
      <div
      ref={rootRef}
      className="cs-headless-room"
      aria-hidden="true"
      style={{
        position: 'absolute',
        width: 0,
        height: 0,
        minWidth: 0,
        minHeight: 0,
        overflow: 'hidden',
        opacity: 0,
        pointerEvents: 'none',
      }}
      data-testid="capsule-headless-room"
      data-room-adapter-attempted={roomAdapterAttempted ? 'true' : 'false'}
      data-room-adapter-outcome={roomAdapterOutcome}
      data-readiness-ready={renderedReadiness.ready ? 'true' : 'false'}
      data-room-name-present={sourceParameters?.roomName ? 'true' : 'false'}
      data-member-present={sourceParameters?.member ? 'true' : 'false'}
      data-room-validated={sourceParameters?.validated === true ? 'true' : 'false'}
      data-primary-socket-present={sourceParameters?.socket ? 'true' : 'false'}
      data-primary-socket-connected={sourceParameters?.socket?.connected === true ? 'true' : 'false'}
      data-primary-socket-emittable={typeof sourceParameters?.socket?.emit === 'function' ? 'true' : 'false'}
      data-primary-socket-hostname={safeSocketHostname(sourceParameters?.socket)}
      data-local-socket-hostname={safeSocketHostname(sourceParameters?.localSocket)}
      data-live-click-audio-present={typeof sourceParameters?.clickAudio === 'function' ? 'true' : 'false'}
      data-live-click-video-present={typeof sourceParameters?.clickVideo === 'function' ? 'true' : 'false'}
      data-media-devices-ready={typeof sourceParameters?.mediaDevices?.getUserMedia === 'function' ? 'true' : 'false'}
      data-check-media-permission={sourceParameters?.checkMediaPermission === true ? 'true' : 'false'}
      data-has-audio-permission={sourceParameters?.hasAudioPermission === true ? 'true' : 'false'}
      data-has-video-permission={sourceParameters?.hasVideoPermission === true ? 'true' : 'false'}
      data-audio-only-room={sourceParameters?.audioOnlyRoom === true ? 'true' : 'false'}
      data-admin-restrict-setting={sourceParameters?.adminRestrictSetting === true ? 'true' : 'false'}
      data-support-max-room={sourceParameters?.supportMaxRoom === true ? 'true' : 'false'}
      data-support-flex-room={sourceParameters?.supportFlexRoom === true ? 'true' : 'false'}
      data-audio-setting-allow={sourceParameters?.audioSetting === 'allow' ? 'true' : 'false'}
      data-video-setting-allow={sourceParameters?.videoSetting === 'allow' ? 'true' : 'false'}
      data-local-audio-producer-live={String(transportEvidence.localAudioProducerLive)}
      data-local-video-producer-live={String(transportEvidence.localVideoProducerLive)}
      data-local-video-producer-paused={String(renderedVideoProducer?.paused === true)}
      data-local-video-track-muted={String(renderedVideoProducer?.track?.muted === true)}
      data-local-video-outbound-rtp={String(rtpEvidence.localVideoOutbound)}
      data-local-video-media-live={String(renderedMediaEvidence.localVideoLive)}
      data-remote-audio-consumer-live={String(transportEvidence.remoteAudioConsumerLive)}
      data-remote-video-consumer-live={String(transportEvidence.remoteVideoConsumerLive)}
      data-remote-video-consumer-paused={String(renderedVideoConsumer?.paused === true)}
      data-remote-video-producer-paused={String(renderedVideoConsumer?.producerPaused === true)}
      data-remote-video-track-muted={String(renderedVideoConsumer?.track?.muted === true)}
      data-remote-video-inbound-rtp={String(rtpEvidence.remoteVideoInbound)}
      data-remote-video-stream-count={String(renderedRemoteVideoStreamStates.length)}
      data-remote-video-stream-states={renderedRemoteVideoStreamStates.join(',')}
      data-remote-video-media-live={String(renderedMediaEvidence.remoteVideoLive)}
      data-consumer-device-ready={String(transportEvidence.consumerDeviceReady)}
      data-consumer-signal-connected={String(transportEvidence.consumerSignalConnected)}
      data-consumer-socket-count={String(transportEvidence.consumerSocketCount)}
      data-consumer-endpoint-hosts={transportEvidence.consumerEndpointHosts.join(',')}
      data-consumer-reservation-count={String(transportEvidence.consumerReservationCount)}
      data-consumer-producer-announcement-count={String(passiveSocketEvidence.producerAnnouncementCount)}
      data-consumer-transport-request-count={String(passiveSocketEvidence.transportRequestCount)}
      data-consumer-consume-request-count={String(passiveSocketEvidence.consumeRequestCount)}
      data-remote-audio-producer-advertised={String(transportEvidence.remoteAudioProducerAdvertised)}
      data-remote-video-producer-advertised={String(transportEvidence.remoteVideoProducerAdvertised)}
      data-consumer-transport-count={String(transportEvidence.consumerTransportCount)}
      data-screen-id-present={String(Boolean(sourceParameters?.screenId))}
      data-screen-roster-id-present={String(Boolean(renderedRosterScreenId))}
      data-screen-share-started={String(sourceParameters?.shareScreenStarted === true)}
      data-screen-already-on={String(sourceParameters?.screenAlreadyOn === true)}
      data-screen-consume-reserved={String(Boolean(renderedScreenId
        && (sourceParameters?.consumingTransports || []).includes(renderedScreenId)))}
      data-screen-consumer-present={String(Boolean(renderedScreenConsumerEntry))}
      data-screen-consumer-live={String(renderedScreenTrack?.readyState === 'live')}
      data-screen-consumer-muted={String(renderedScreenTrack?.muted === true)}
      data-screen-consumer-paused={String(renderedScreenConsumerEntry?.consumer?.paused === true)}
      data-screen-remote-stream-live={String(renderedRemoteScreenTrack?.readyState === 'live')}
      >
        <HeadlessSdkEngine
        PrejoinPage={PreJoinPage}
        returnUI={false}
        reloadOnExit={false}
        connectMediaSFU={connectMediaSFU}
        credentials={credentials}
        noUIPreJoinOptions={joinOptions}
        joinMediaSFURoom={typeof joinMediaSFURoom === 'function' ? invokeJoinMediaSFURoom : undefined}
        createMediaSFURoom={typeof createMediaSFURoom === 'function' ? invokeCreateMediaSFURoom : undefined}
        localLink={localLink}
        sourceParameters={sdkBridgeSeedRef.current}
        updateSourceParameters={handleSdkSourceParameters}
        onMediaChanged={handleSdkMediaChanged}
        customVideoCard={mediaCardVariant === 'capsule' ? CapsuleVideoCard : undefined}
        customAudioCard={mediaCardVariant === 'capsule' ? CapsuleAudioCard : undefined}
        customMiniCard={mediaCardVariant === 'capsule' ? CapsuleMiniCard : undefined}
        />
      </div>
      {localClassroomTestCameraEnabled() ? (
        <aside aria-label="Local simulated camera test" style={{ position: 'fixed', bottom: 16, left: 16, zIndex: 10000, padding: 14, borderRadius: 12, background: '#07111f', color: '#fff', border: '1px solid #38bdf8' }}>
          <strong>Local simulated camera test</strong>
          <p>No camera device is used. End the room to stop the test source.</p>
          <button type="button" onClick={() => { void publishDeterministicVideo(); }}>Start simulated camera</button>
          <p>Outgoing media: {transportEvidence.localVideoProducerLive ? 'producer available' : 'not yet available'}</p>
        </aside>
      ) : null}
      {localCustomRecordingCanaryEnabled() ? (
        <section
          aria-label="Custom recording canary"
          style={{
            position: 'fixed', right: 12, bottom: 12, zIndex: 10000, width: 360,
            padding: 12, border: '1px solid #25d366', borderRadius: 12,
            background: '#071713ee', color: '#effff5', font: '12px/1.35 system-ui',
          }}
        >
          <strong>Custom recording canary</strong>
          <textarea
            ref={canaryConfigRef}
            aria-label="Custom recording config JSON"
            placeholder="Recording config JSON"
            style={{ width: '100%', minHeight: 72, marginTop: 8 }}
          />
          <button type="button" onClick={() => runCanaryPanelAction('startCustomRecording', canaryConfigRef)}>
            Start custom recording canary
          </button>
          <textarea
            ref={canaryEventRef}
            aria-label="Custom recording scene event JSON"
            placeholder="Scene event JSON"
            style={{ width: '100%', minHeight: 56, marginTop: 8 }}
          />
          <button type="button" onClick={() => runCanaryPanelAction('emitCustomRecordingSceneEvent', canaryEventRef)}>
            Emit custom scene event
          </button>
          <button type="button" onClick={() => runCanaryPanelAction('pauseOrResumeRecording')}>
            Pause or resume custom recording
          </button>
          <button type="button" onClick={() => runCanaryPanelAction('stopCustomRecording')}>
            Stop custom recording canary
          </button>
          <output aria-label="Custom recording canary result" style={{ display: 'block', marginTop: 8 }}>
            {canaryResult}
          </output>
        </section>
      ) : null}
    </>
  );
}

export default CapsuleHeadlessRoom;
