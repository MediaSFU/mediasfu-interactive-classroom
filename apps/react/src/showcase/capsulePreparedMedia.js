/**
 * Turning what MediaSFU has published into a `MediaStream` you can attach.
 *
 * Lifted out of the lean chat call, which is where these rules were settled the
 * expensive way, so every capsule surface resolves media the same way instead of
 * each one rediscovering them. The SDK's own readers — `getRemoteVideoStreams`,
 * `getLocalVideoStream`, `getAudioGridComponents` — remain the first call for
 * anything they cover; nothing here re-derives them.
 *
 * What this adds on top is the case those readers cannot cover: a consumer that
 * is live and delivering while the exposed stream collections have not caught up
 * with it. Measured on a real classroom — `consumerTransports` carrying an
 * unpaused video consumer with a live, unmuted track for the teacher's producer,
 * and both `allVideoStreams` and `oldAllStreams` empty. The SDK's prepared card
 * for that participant still holds the track, and a track is real media, so the
 * card can be mined for it rather than showing a learner an avatar.
 */
import React from 'react';

const TRACK_STREAMS = new WeakMap();

// `enabled` and `muted` are not interchangeable, and treating them as one test
// was what stalled this surface.
//
// `muted` is driven by the sending side: a freshly consumed remote track reports
// `muted: true` until its first frame decodes, and no frame can decode until the
// track is attached to a <video>. Requiring `muted === false` before attaching
// therefore deadlocks the remote camera permanently. Neither reference gates on
// it — SpaceDetails.tsx filters nothing and the React Native handoff filters
// only on `item?.stream` being present.
//
// `enabled` is set locally by the application. MediaSFU clears it on the local
// camera track when the user turns video off, and such a track really does
// decode as a black frame, so it stays part of the renderability test.
export function isLiveTrack(track, kind = 'video', requireRenderable = false) {
  return track?.kind === kind
    && track.readyState === 'live'
    && (!requireRenderable || track.enabled !== false);
}

export function liveMediaStream(value, kind = 'video', requireRenderable = false) {
  const stream = value && typeof value.getTracks === 'function' ? value : value?.stream;
  if (!stream || typeof stream.getTracks !== 'function') return null;
  try {
    const tracks = stream.getTracks().filter((track) => isLiveTrack(track, kind, requireRenderable));
    if (!tracks.length) return null;
    // MediaSFU can publish a new MediaStream wrapper while retaining the same
    // native producer track. Treat the track as the stable identity; otherwise
    // the owned <video> repeatedly clears/reassigns srcObject before decoding.
    const track = tracks[0];
    const existing = TRACK_STREAMS.get(track);
    if (existing) return existing;
    TRACK_STREAMS.set(track, stream);
    return stream;
  } catch (_) {
    return null;
  }
}

export function mediaStreamFromTrack(track, requireRenderable = false) {
  if (!isLiveTrack(track, 'video', requireRenderable)) return null;
  if (typeof MediaStream !== 'function') return null;
  try {
    if (TRACK_STREAMS.has(track)) return TRACK_STREAMS.get(track);
    const stream = new MediaStream([track]);
    TRACK_STREAMS.set(track, stream);
    return stream;
  } catch (_) {
    return null;
  }
}


export function streamCandidate(value, { requireRenderable = false } = {}) {
  const props = value?.props || {};
  const participant = props.participant || props.participantData || props.user || props.memberInfo || {};
  const streamValue = value?.videoStream || props.videoStream || props.stream;
  const stream = liveMediaStream(value, 'video', requireRenderable)
    || liveMediaStream(streamValue, 'video', requireRenderable)
    || mediaStreamFromTrack(value?.consumer?.track, requireRenderable)
    || mediaStreamFromTrack(value?.track, requireRenderable)
    || mediaStreamFromTrack(streamValue?.consumer?.track, requireRenderable)
    || mediaStreamFromTrack(streamValue?.track, requireRenderable);
  if (!stream) return null;
  return Object.freeze({
    stream,
    producerId: value?.producerId || value?.remoteProducerId
      || value?.consumer?.producerId || value?.consumer?.id || value?.id
      || props.producerId || props.remoteProducerId || props.sourceId
      || participant.videoID || participant.videoId || participant.videoProducerId || '',
    name: value?.name || value?.participantName || value?.member
      || props.name || props.participantName || props.member
      || participant.name || participant.displayName || participant.userName || '',
    label: [value?.kind, value?.role, value?.label, value?.title, value?.name, value?.participantName,
      props['data-media-kind'], props['data-stream-kind'], props['aria-label'], props.label, props.name]
      .filter(Boolean).join(' '),
  });
}


export function uniqueStreamCandidates(values, options) {
  const candidates = [];
  const seen = new Set();
  const seenMediaKeys = new Set();
  values.forEach((value) => {
    const candidate = streamCandidate(value, options);
    if (!candidate || seen.has(candidate.stream)) return;
    const mediaKeys = streamMediaIdentityKeys(candidate.stream);
    if (mediaKeys.some((key) => seenMediaKeys.has(key))) return;
    seen.add(candidate.stream);
    mediaKeys.forEach((key) => seenMediaKeys.add(key));
    candidates.push(candidate);
  });
  return candidates;
}


// A MediaSFU source snapshot may expose one native camera track through more
// than one MediaStream wrapper. Object identity alone therefore cannot tell a
// local self-view apart from a remote candidate. Track IDs are the strongest
// stable identity; stream IDs are the fallback when a test/browser surface has
// no track IDs. Only video-track identities are included so a microphone or
// screen candidate cannot accidentally suppress camera media.
export function streamMediaIdentityKeys(stream) {
  if (!stream) return [];
  const keys = [];
  let tracks = [];
  try {
    tracks = typeof stream.getVideoTracks === 'function'
      ? stream.getVideoTracks()
      : typeof stream.getTracks === 'function'
        ? stream.getTracks().filter((track) => track?.kind === 'video')
        : [];
  } catch (_) {
    tracks = [];
  }
  tracks.forEach((track) => {
    if (track?.id) keys.push(`track:${track.id}`);
  });
  if (!tracks.some((track) => track?.id) && stream.id) keys.push(`stream:${stream.id}`);
  return keys;
}

/** Screens and whiteboards are not cameras and must never take a camera seat. */
export function isNonCameraProjection(value) {
  const text = typeof value === 'string'
    ? value
    : [value?.label, value?.name, value?.participantName, value?.producerId].filter(Boolean).join(' ');
  return /\b(?:screen|screenshare|screen-share|share|whiteboard|board|canvas)\b/i.test(text);
}

/** Every prepared SDK card, main projection and every other page. */
export function allPreparedElements(parameters = {}) {
  const pages = Array.isArray(parameters.otherGridStreams) ? parameters.otherGridStreams : [];
  return [
    ...(Array.isArray(parameters.mainGridStream) ? parameters.mainGridStream : []),
    ...pages.flatMap((page) => (Array.isArray(page) ? page : [])),
  ].filter(React.isValidElement);
}

/** The prepared cards that carry a usable camera track, screens excluded. */
export function preparedCameraCandidates(parameters = {}, options) {
  return uniqueStreamCandidates(allPreparedElements(parameters), options)
    .filter((candidate) => !isNonCameraProjection(candidate));
}

/**
 * The camera one named participant is publishing, mined from prepared cards.
 *
 * Producer id first, then name; a single remaining candidate is accepted only
 * when the caller says the room is small enough for that to be unambiguous.
 * A candidate carrying the viewer's own identity is never returned — promoting
 * your own camera into somebody else's seat is worse than showing no picture.
 */
export function preparedStreamForParticipant(parameters = {}, {
  producerId = '',
  name = '',
  selfName = '',
  allowSingleton = false,
} = {}) {
  const candidates = preparedCameraCandidates(parameters, { requireRenderable: true })
    .filter((candidate) => {
      const candidateName = String(candidate.name || '').trim().toLowerCase();
      return !candidateName || candidateName !== String(selfName || '').trim().toLowerCase();
    });
  if (!candidates.length) return null;
  if (producerId) {
    const exact = candidates.find((candidate) => candidate.producerId === producerId);
    if (exact) return exact.stream;
  }
  if (name) {
    const byName = candidates.filter((candidate) => (
      String(candidate.name || '').trim().toLowerCase() === String(name).trim().toLowerCase()
    ));
    if (byName.length === 1) return byName[0].stream;
  }
  return allowSingleton && candidates.length === 1 ? candidates[0].stream : null;
}

/**
 * The track a live consumer is already delivering, taken from the transport.
 *
 * The last place media can be when every published collection is empty. Measured
 * on a real classroom: `consumerTransports` held an unpaused video consumer for
 * the teacher's producer with a live, unmuted track, `allVideoStreams` and
 * `oldAllStreams` were both empty, and the SDK's prepared card for that
 * participant was a `CapsuleMiniCard` — an identity placeholder with no media on
 * it at all. Every reader was telling the truth; the stream simply had not been
 * published anywhere they look, and the learner sat in front of an avatar while
 * their browser was decoding the teacher's camera.
 *
 * Keyed on producer id, which is the only authoritative link between a roster
 * record and a track, so this widens where we look without widening what we are
 * willing to guess.
 */
export function consumerStreamForProducer(parameters = {}, producerId = '', kind = 'video') {
  const wanted = String(producerId || '').trim();
  if (!wanted) return null;
  const transports = Array.isArray(parameters?.consumerTransports) ? parameters.consumerTransports : [];
  // The SDK can retain several exact consumers while replacing one with a
  // newly decoded consumer. The newest entry is not always the real camera:
  // during breakout/page transitions it can be a 2x2 time-zero placeholder.
  // Prefer the candidate with the largest advertised video dimensions, then
  // the newest entry. This keeps a decoded track attached instead of selecting
  // a live-but-black placeholder merely because it was appended last.
  const matches = transports.filter((entry) => (
    entry?.producerId === wanted
      && (entry?.consumer?.kind || entry?.consumer?.track?.kind) === kind
  ));
  // Prefer a consumer the SDK has already resumed. A breakout/page transition
  // can retain the previous paused consumer alongside the new one; both carry
  // a live track, but attaching the paused entry paints a permanent black tile
  // until another pagination pass happens. A paused consumer remains a valid
  // fallback (attaching it lets the first frame decode once the SDK resumes it),
  // so this is a ranking preference rather than a hard filter.
  const ranked = matches
    .map((entry, index) => {
      const track = entry?.consumer?.track;
      let settings = {};
      try { settings = track?.getSettings?.() || {}; } catch (_) { /* ignore */ }
      const width = Number(settings.width) || 0;
      const height = Number(settings.height) || 0;
      return {
        entry,
        index,
        track,
        area: width * height,
        resumed: entry?.consumer?.paused === true ? 0 : 1,
      };
    })
    .sort((left, right) => right.resumed - left.resumed
      || right.area - left.area || right.index - left.index);
  for (const candidate of ranked) {
    const stream = mediaStreamFromTrack(candidate.track, false);
    if (stream) return stream;
  }
  return null;
}
