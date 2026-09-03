export function getPrimaryMediaSocket(parameters = {}) {
  return parameters?.socket || null;
}

export function getMediaReadiness(parameters = {}) {
  const socket = getPrimaryMediaSocket(parameters);

  if (!parameters?.roomName) return { ready: false, reason: 'Waiting for the room name.' };
  if (!parameters?.member) return { ready: false, reason: 'Waiting for the participant identity.' };
  if (parameters.validated !== true) return { ready: false, reason: 'Waiting for MediaSFU to validate the room.' };
  if (!socket?.connected) return { ready: false, reason: 'Connecting to the MediaSFU room.' };
  if (typeof socket.emit !== 'function') return { ready: false, reason: 'The room signal is not ready yet.' };
  if (parameters.device?.loaded !== true) {
    return { ready: false, reason: 'Waiting for the MediaSFU media device.' };
  }

  return { ready: true, reason: '' };
}

export function getUsableChatSocket(parameters = {}) {
  return [parameters?.localSocket, parameters?.socket].find((socket) => (
    socket?.connected === true && typeof socket.emit === 'function'
  )) || null;
}

const SENSITIVE_SOURCE_PARAMETER_KEYS = new Set([
  'apiKey',
  'apiToken',
  'apiUserName',
  'authToken',
  'credentials',
  'createCode',
  'endGrant',
  'grant',
  'invite',
  'joinGrant',
  'link',
  'password',
  'reference',
  'roomSecret',
  'secret',
  'token',
]);

/**
 * Publish only the live SDK projection needed by custom capsule UIs. Sockets,
 * streams, prepared React media cards, messages, and readiness flags stay
 * usable; credential/grant/link fields are removed before parent state sees
 * the parameter bag.
 */
export function getRedactedLiveSourceParameters(parameters = {}) {
  if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) return {};
  return Object.fromEntries(Object.entries(parameters).filter(([key]) => (
    !SENSITIVE_SOURCE_PARAMETER_KEYS.has(key)
  )));
}

function hasLiveTrack(stream, kind) {
  if (!stream || typeof stream.getTracks !== 'function') return false;
  try {
    return stream.getTracks().some((track) => (
      track?.kind === kind && track.readyState === 'live'
    ));
  } catch {
    return false;
  }
}

function hasLiveConsumerTrack(consumerTransports, kind) {
  if (!Array.isArray(consumerTransports)) return false;
  return consumerTransports.some((entry) => {
    const consumer = entry?.consumer;
    const track = consumer?.track;
    return consumer?.closed !== true
      && track?.kind === kind
      && track.readyState === 'live';
  });
}

function hasLiveEndpoint(endpoint, kind) {
  const track = endpoint?.track;
  return endpoint?.closed !== true
    && (endpoint?.kind === kind || track?.kind === kind)
    && track?.readyState === 'live';
}

export function getConnectedConsumeSockets(parameters = {}) {
  if (!Array.isArray(parameters.consume_sockets)) return [];
  return parameters.consume_sockets.flatMap((entry) => (
    entry && typeof entry === 'object' ? Object.values(entry) : []
  )).filter((socket) => socket?.connected === true && typeof socket.emit === 'function');
}

export function getConsumerEndpointHosts(parameters = {}) {
  if (!Array.isArray(parameters.consume_sockets)) return [];
  const hosts = parameters.consume_sockets.flatMap((entry) => (
    entry && typeof entry === 'object' ? Object.keys(entry) : []
  )).map((value) => {
    try {
      return new URL(value.includes('://') ? value : `https://${value}`).hostname.toLowerCase();
    } catch {
      return '';
    }
  }).filter((value) => (
    value && /^(?:[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?|(?:\d{1,3}\.){3}\d{1,3})$/.test(value)
  ));
  return [...new Set(hosts)].slice(0, 4);
}

export function getRedactedTransportEvidence(parameters = {}) {
  const producers = {
    audio: [parameters.audioProducer, parameters.localAudioProducer],
    video: [parameters.videoProducer, parameters.localVideoProducer],
  };
  const participants = Array.isArray(parameters.participants) ? parameters.participants : [];
  const remoteParticipants = participants.filter((participant) => (
    participant?.name && participant.name !== parameters.member
  ));
  const hasProducerReference = (value) => (
    typeof value === 'string' && value.length > 3 && value.toLowerCase() !== 'none'
  );
  return Object.freeze({
    schemaVersion: '1.0.0',
    localAudioProducerLive: producers.audio.some((producer) => hasLiveEndpoint(producer, 'audio')),
    localVideoProducerLive: producers.video.some((producer) => hasLiveEndpoint(producer, 'video')),
    remoteAudioConsumerLive: hasLiveConsumerTrack(parameters.consumerTransports, 'audio'),
    remoteVideoConsumerLive: hasLiveConsumerTrack(parameters.consumerTransports, 'video'),
    consumerDeviceReady: parameters.device?.loaded === true,
    consumerSignalConnected: getConnectedConsumeSockets(parameters).length > 0,
    consumerSocketCount: Math.min(20, getConnectedConsumeSockets(parameters).length),
    consumerEndpointHosts: getConsumerEndpointHosts(parameters),
    consumerReservationCount: Math.min(100, Array.isArray(parameters.consumingTransports)
      ? parameters.consumingTransports.length : 0),
    remoteAudioProducerAdvertised: remoteParticipants.some((participant) => (
      hasProducerReference(participant.audioID)
    )),
    remoteVideoProducerAdvertised: remoteParticipants.some((participant) => (
      hasProducerReference(participant.videoID)
    )),
    consumerTransportCount: Math.min(100, Array.isArray(parameters.consumerTransports)
      ? parameters.consumerTransports.length : 0),
  });
}

function uniqueStreams(candidates) {
  const streams = new Set();
  candidates.forEach((candidate) => {
    const stream = candidate?.stream || candidate;
    if (stream && typeof stream.getTracks === 'function') streams.add(stream);
  });
  return [...streams];
}

function mediaStreamFromEntry(entry) {
  if (entry?.stream && typeof entry.stream.getTracks === 'function') return entry.stream;
  return typeof entry?.getTracks === 'function' ? entry : null;
}

function exactParticipantStream(entries, producerId, participantName) {
  const candidates = Array.isArray(entries) ? entries : [];
  if (typeof producerId === 'string' && producerId.length > 3 && producerId.toLowerCase() !== 'none') {
    return mediaStreamFromEntry(candidates.find((entry) => entry?.producerId === producerId));
  }
  if (!participantName) return null;
  const nameMatches = candidates.filter((entry) => entry?.name === participantName);
  return nameMatches.length === 1 ? mediaStreamFromEntry(nameMatches[0]) : null;
}

async function resolveParticipantStream(parameters, live, participant, kind) {
  const sdkResolver = typeof live.getParticipantMedia === 'function'
    ? live.getParticipantMedia
    : parameters.getParticipantMedia;
  if (typeof sdkResolver === 'function') {
    const request = {
      ...(participant?.id ? { id: participant.id } : {}),
      name: participant?.name || '',
      kind,
    };
    try {
      // The installed SDK implementation is positional: (id, name, kind).
      const resolved = await sdkResolver.call(
        live,
        participant?.id || '',
        participant?.name || '',
        kind,
      );
      if (resolved && typeof resolved.getTracks === 'function') return resolved;
    } catch {
      // A documented object-form resolver may reject positional arguments.
    }
    try {
      // Keep compatibility with the object form shown in the SDK documentation.
      const resolved = await sdkResolver.call(live, request);
      if (resolved && typeof resolved.getTracks === 'function') return resolved;
    } catch {
      // A custom display can still degrade to exposed stream lists when a
      // particular stream is absent or its resolver is unavailable.
    }
  }
  const entries = kind === 'video' ? live.allVideoStreams : live.allAudioStreams;
  const producerId = kind === 'video' ? participant?.videoID : participant?.audioID;
  return exactParticipantStream(entries, producerId, participant?.name);
}

/**
 * Maps participant metadata to actual MediaStreams without touching sockets or
 * transports. The SDK's documented `getParticipantMedia` helper is primary.
 * Its exposed stream arrays are a compatibility fallback, matched by producer
 * ID first and by a unique display name only when no producer ID is available.
 */
export async function getParticipantMediaBindings(parameters = {}) {
  const live = parameters.getUpdatedAllParams?.() || parameters;
  const participants = Array.isArray(live.participants) ? live.participants : [];
  const bindings = await Promise.all(participants.map(async (participant) => {
    const isSelf = participant?.name === live.member;
    const localVideo = isSelf
      ? uniqueStreams([live.localStreamVideo, live.localStream]).find((stream) => hasLiveTrack(stream, 'video')) || null
      : null;
    const localAudio = isSelf
      ? uniqueStreams([live.localStreamAudio, live.localStream]).find((stream) => hasLiveTrack(stream, 'audio')) || null
      : null;
    return Object.freeze({
      participant,
      videoStream: await resolveParticipantStream(parameters, live, participant, 'video') || localVideo,
      audioStream: await resolveParticipantStream(parameters, live, participant, 'audio') || localAudio,
      isSelf,
    });
  }));
  return Object.freeze(bindings);
}

/**
 * Produces the only browser-visible media acceptance projection. It deliberately
 * returns capability booleans and a count only: never stream objects, tracks,
 * participant names, IDs, room data, or credentials.
 *
 * The source fields are MediaSFU SDK state fields documented by its exported
 * initialValuesState types: localStream/localStreamAudio/localStreamVideo,
 * allVideoStreams/allAudioStreams/oldAllStreams, consumerTransports,
 * participants, and participantsAll.
 */
export function getRedactedMediaEvidence(parameters = {}) {
  const localStreams = uniqueStreams([
    parameters.localStream,
    parameters.localStreamAudio,
    parameters.localStreamVideo,
  ]);
  const localStreamSet = new Set(localStreams);
  const remoteStreams = uniqueStreams([
    ...(Array.isArray(parameters.allVideoStreams) ? parameters.allVideoStreams : []),
    ...(Array.isArray(parameters.allAudioStreams) ? parameters.allAudioStreams : []),
    ...(Array.isArray(parameters.oldAllStreams) ? parameters.oldAllStreams : []),
  ]).filter((stream) => !localStreamSet.has(stream));
  const participantCount = Math.min(10_000, Math.max(
    Array.isArray(parameters.participants) ? parameters.participants.length : 0,
    Array.isArray(parameters.participantsAll) ? parameters.participantsAll.length : 0,
  ));

  return Object.freeze({
    schemaVersion: '1.0.0',
    localAudioLive: localStreams.some((stream) => hasLiveTrack(stream, 'audio')),
    localVideoLive: localStreams.some((stream) => hasLiveTrack(stream, 'video')),
    remoteAudioLive: remoteStreams.some((stream) => hasLiveTrack(stream, 'audio'))
      || hasLiveConsumerTrack(parameters.consumerTransports, 'audio'),
    remoteVideoLive: remoteStreams.some((stream) => hasLiveTrack(stream, 'video'))
      || hasLiveConsumerTrack(parameters.consumerTransports, 'video'),
    remoteParticipantCount: Math.max(0, participantCount - 1),
  });
}

/**
 * Does this SDK alert mean the room is over?
 *
 * The SDK's `meetingEnded` handler raises exactly:
 *   "The event has ended. You will be redirected to the home page in 2 seconds."
 *
 * Callers previously tested for `/meeting has ended/i`, which never matched that
 * wording, so a host ending the call was invisible to both sides: the host's
 * auto-cleanup never ran, and a guest sat in a room that no longer existed.
 *
 * Note the SDK suppresses this alert entirely when `eventType === 'chat'`, so an
 * alert is authoritative when present but its absence proves nothing — keep the
 * SDK exit callback as the other signal.
 */
export function isRoomEndedAlert(message) {
  return typeof message === 'string' && /\b(?:event|meeting|room|call)\s+has\s+ended\b/i.test(message);
}
