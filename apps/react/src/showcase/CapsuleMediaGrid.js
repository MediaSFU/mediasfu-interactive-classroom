import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Video, VideoOff } from 'lucide-react';
import {
  getCurrentParams,
  getLocalVideoStream,
  getParticipantMedia,
  getRemoteVideoStreams,
  listParticipantMediaStates,
} from 'mediasfu-reactjs';
import {
  consumerStreamForProducer,
  liveMediaStream,
  preparedStreamForParticipant,
} from './capsulePreparedMedia';
import { isSigningAvatar } from './classroomLiveFeatures';
import './CapsuleMediaGrid.css';

/**
 * Our own participant grid — no MediaSFU default grid, no prepared SDK cards.
 *
 * The auction and the chat call already own their card chrome; this is the same
 * move for every other capsule surface. `ModernFlexibleVideo` was doing the
 * layout here, and it sizes itself to its content with inline `max-width` /
 * `max-height`, so it sat 420px wide inside a 1120px stage and could only be
 * wrestled back with `!important` on both axes. Owning the grid removes that
 * fight entirely and lets each surface decide how media is framed.
 *
 * Contract this deliberately follows (see the capsule media card notes):
 *
 *  - **Every participant gets a card**, including one with no media at all. A
 *    room where someone is present but invisible reads as broken.
 *  - **Gate video on `hasVideo`, never on `muted`.** `muted` is sender-driven
 *    and remote tracks stay muted until the first frame decodes, so gating
 *    attachment on it deadlocks.
 *  - **State is always shown.** A card without mic/camera indicators is the
 *    "Camera live over a black rectangle" defect in another costume.
 */

/**
 * The remote camera the SDK is actually delivering.
 *
 * `getRemoteVideoStreams` is the SDK's own reader and already merges
 * `oldAllStreams` — where the host's stream is parked during conference layout
 * — with `allVideoStreams`, and drops the local `youyou` placeholder. Verified
 * against the installed build rather than assumed; re-deriving that merge here
 * would be a second copy of a rule the SDK owns.
 *
 * What is left to this function is the choice *between* the streams it returns:
 * producer id first — the only authoritative link between a roster record and a
 * track — then name, and only then being the single remote camera in the room.
 * Never guess between several.
 */
function remoteVideoFor(parameters, state, {
  strictParticipantMedia = false,
  excludeStreamName = '',
  excludeProducerIds = [],
} = {}) {
  let remote = [];
  try { remote = getRemoteVideoStreams({ parameters }) || []; } catch (_) { return null; }
  const excludedProducers = new Set((Array.isArray(excludeProducerIds) ? excludeProducerIds : [])
    .map((value) => String(value || '').trim()).filter(Boolean));
  const candidates = remote
    .map((entry) => ({ stream: entry?.stream, producerId: entry?.producerId || '', name: entry?.name || '' }))
    // Your own producer is published into the same list under its real id, so
    // without this a guest can have their own camera promoted into somebody
    // else's card by the single-camera fallback below.
    .filter((candidate) => candidate.stream && candidate.name !== parameters?.member)
    .filter((candidate) => !excludeStreamName || candidate.name !== excludeStreamName)
    .filter((candidate) => !excludedProducers.has(String(candidate.producerId || '').trim()))
    .filter((candidate) => !isTinyPlaceholderStream(candidate.stream));
  const producerId = state.participant?.videoID || state.participant?.videoId || '';
  if (producerId) {
    // The SDK keeps the old 2x2 placeholder before the newly decoded stream in
    // its merged collection during a layout change. Prefer the newest exact
    // producer entry rather than permanently pinning the card to the first.
    const exact = [...candidates].reverse()
      .find((candidate) => candidate.producerId === producerId);
    if (exact) return exact.stream;
  }
  const byName = candidates.filter((candidate) => candidate.name === state.name);
  if (byName.length === 1) return byName[0].stream;
  // A composited/program source and a participant camera can coexist in the
  // same room. On those surfaces, "the only remote video" is not evidence of
  // participant ownership: it may be the WHIP program. Strict grids therefore
  // stop at producer id or exact participant name.
  if (strictParticipantMedia) return null;
  return candidates.length === 1 ? candidates[0].stream : null;
}

/** Attaches a MediaStream imperatively; `srcObject` is not a DOM attribute. */
function ParticipantVideo({ stream, name, mirrored = false, screen = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    node.srcObject = stream || null;
    // Autoplay is browser-owned; a rejection here is not an error we can fix.
    try { node.play?.().catch?.(() => {}); } catch (_) { /* ignore */ }
    return () => {
      // Detaching srcObject alone leaves Chromium's media pipeline holding the
      // removed <video> (and React's non-bubbling media listeners) across room
      // lifecycles in development builds. Explicitly stop playback and reset
      // the element so the browser can release that pipeline after unmount.
      try { node.pause?.(); } catch (_) { /* ignore browser-owned playback */ }
      if (node.srcObject === stream) node.srcObject = null;
      try { node.removeAttribute('src'); node.load?.(); } catch (_) { /* ignore */ }
    };
  }, [stream]);
  return (
    <video
      ref={ref}
      className={`capsule-media-grid__video${mirrored ? ' is-mirrored' : ''}${screen ? ' is-screen' : ''}`}
      data-testid="capsule-media-grid-video"
      data-media-kind={screen ? 'screenshare' : 'camera'}
      aria-label={`${name} ${screen ? 'shared screen' : 'camera'}`}
      autoPlay
      playsInline
      muted
    />
  );
}

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts[1]?.[0] || '')).toUpperCase();
}

/* MediaSFU can briefly expose its 2x2 black video placeholder under the real
 * participant producer id while the decoded stream is also available in a
 * later collection entry. It is signalling state, not a camera picture. If we
 * attach it, the element reports HAVE_ENOUGH_DATA forever at currentTime 0 and
 * paints black. Track settings are available before DOM attachment, so reject
 * only the unmistakable 1-2px placeholder and let the resolver continue. */
function isTinyPlaceholderStream(stream) {
  try {
    const track = stream?.getVideoTracks?.()[0]
      || stream?.getTracks?.().find((candidate) => candidate?.kind === 'video');
    const settings = track?.getSettings?.() || {};
    return Number(settings.width) > 0
      && Number(settings.height) > 0
      && Number(settings.width) <= 2
      && Number(settings.height) <= 2;
  } catch (_) {
    return false;
  }
}

function plannedParticipantState(name) {
  return {
    name,
    isSelf: false,
    isHost: false,
    muted: true,
    hasAudio: false,
    hasVideo: false,
    isPlaceholder: true,
    participant: null,
  };
}

function plannedStateForRoom(name, parameters = {}) {
  const planned = plannedParticipantState(name);
  if (!name || name !== parameters.member) return planned;
  return {
    ...planned,
    isSelf: true,
    isHost: true,
    hasVideo: Boolean(parameters.videoAlreadyOn),
    hasAudio: Boolean(parameters.audioAlreadyOn),
  };
}

function ParticipantCard({
  state,
  stream,
  local = {},
  connectingLabel = 'Camera starting…',
  connectingAriaLabel = 'camera starting',
  connectingTitle = 'Camera on, picture arriving',
}) {
  const { isSelf, isHost, muted, isPlaceholder } = state;
  const name = isSigningAvatar(state.name) ? 'Signing avatar' : state.name;
  // The rule settled on the chat-call surface: only your own *camera* is
  // mirrored (people expect their self-view to behave like a mirror), and a
  // shared screen is never mirrored and never cropped — `cover` slices the
  // edges off slides and code.
  const screen = Boolean(isSelf && (local.screenAlreadyOn || local.shareScreenStarted));
  const mirrored = Boolean(isSelf && !screen);
  // For yourself the roster is not the source of truth; the local flags are.
  // A resolved live track is stronger evidence than the SDK roster flag. In a
  // real two-up cut the consumer was decoding while `hasVideo` briefly fell
  // back to false; keeping the roster flag as a hard display gate replaced a
  // playing picture with an avatar in the second monitor.
  const hasVideo = isSelf
    ? Boolean(local.videoAlreadyOn || stream)
    : Boolean(state.hasVideo || stream);
  const hasAudio = isSelf ? Boolean(local.audioAlreadyOn) : state.hasAudio;
  const showVideo = hasVideo && Boolean(stream);
  // The latest roster can briefly omit an assigned breakout participant while
  // their retained track is still live. A real stream is stronger evidence
  // than that transient placeholder publication, so keep the video card.
  const placeholderPending = isPlaceholder && !showVideo;
  /* Their camera is on and the picture has not arrived yet. Reported as "voice
     only" before, which is simply untrue — it told a learner the teacher had
     chosen not to be seen while the teacher's camera was plainly running, and
     it disagreed with the panel's own "Camera live" chip a few pixels away. */
  const connecting = hasVideo && !stream;
  const cardState = showVideo ? 'video' : placeholderPending ? 'queued' : connecting ? 'connecting' : hasAudio ? 'voice' : 'idle';
  return (
    <article
      className={`capsule-media-grid__card${showVideo ? ' is-live' : ''}${cardState === 'connecting' ? ' is-connecting' : ''}${cardState === 'voice' ? ' is-voice' : ''}${placeholderPending ? ' is-placeholder' : ''}`}
      data-testid="capsule-media-grid-card"
      /* Speaking-but-not-on-camera, arriving, and here-but-silent are three
         different states and used to render identically — one grey card with
         initials for all of them. A viewer could not tell who was contributing
         from who had simply not switched anything on. */
      data-card-state={cardState}
      data-signing-avatar={isSigningAvatar(state.name) || undefined}
      aria-label={`${name}${isHost ? ', host' : ''}${cardState === 'voice' ? ', voice only' : ''}${connecting ? `, ${connectingAriaLabel}` : ''}${placeholderPending ? ', queued source' : ''}`}
    >
      {showVideo
        ? <ParticipantVideo stream={stream} name={name} mirrored={mirrored} screen={screen} />
        : (
          <div className="capsule-media-grid__identity" aria-hidden="true">
            <span className="capsule-media-grid__avatar">{initials(name)}</span>
            {placeholderPending
              ? <span className="capsule-media-grid__voice">Awaiting source</span>
              : connecting
              ? <span className="capsule-media-grid__voice">{connectingLabel}</span>
              : hasAudio ? <span className="capsule-media-grid__voice">Voice only</span> : null}
          </div>
        )}

      <footer className="capsule-media-grid__meta">
        <span className="capsule-media-grid__name">
          {name}{isSelf ? ' (you)' : ''}
        </span>
        <span className="capsule-media-grid__state">
          {isHost ? <em className="capsule-media-grid__role">Host</em> : null}
          {/* `muted` is the sender's own flag; it only means anything once a
              track actually exists, so read it alongside hasAudio. */}
          <i
            className={`capsule-media-grid__badge${hasAudio && (isSelf || !muted) ? ' is-on' : ''}`}
            title={!hasAudio ? (isSelf ? 'Your microphone is off' : 'No microphone')
              : (!isSelf && muted) ? 'Muted' : 'Microphone on'}
          >
            {hasAudio && (isSelf || !muted) ? <Mic size={12} /> : <MicOff size={12} />}
          </i>
          <i
            className={`capsule-media-grid__badge${showVideo ? ' is-on' : ''}`}
            title={showVideo ? 'Camera on' : connecting ? connectingTitle : 'Camera off'}
          >
            {showVideo ? <Video size={12} /> : <VideoOff size={12} />}
          </i>
        </span>
      </footer>
    </article>
  );
}

export function CapsuleMediaGrid({
  parameters = {},
  ready = false,
  label = 'Live media',
  className = '',
  maxParticipants = 6,
  /** Maximum columns this particular surface may use; rows continue below it. */
  maxColumns = 3,
  offset = 0,
  participantOrder = null,
  /** Narrows the grid to specific participants (a monitor bound to one input). */
  match = null,
  /** Shown when the room is live but nobody matches — never "pending SDK source". */
  emptyLabel = '',
  /** Named switcher positions that stay visible until their media arrives. */
  placeholderParticipants = null,
  /**
   * MediaSFU page whose streams should be preferred for these cards. Breakout
   * rooms already own one page each; reading it directly avoids resolving a
   * same-named stream from a paused page during a room transition.
   */
  streamPageIndex = null,
  /**
   * Require producer-id or exact-name ownership for remote video. Use this in
   * rooms that also contain an external/program source so that a participant
   * tile can never inherit the program through the singleton fallback.
   */
  strictParticipantMedia = false,
  /** A named external/program source that must never resolve into this grid. */
  excludeStreamName = '',
  /** Producer ids already owned by a promoted screen/program surface. */
  excludeProducerIds = [],
  /** Optional pending-media copy for non-camera surfaces such as a program feed. */
  connectingLabel = 'Camera starting…',
  connectingAriaLabel = 'camera starting',
  connectingTitle = 'Camera on, picture arriving',
}) {
  const [states, setStates] = useState([]);
  const [streams, setStreams] = useState({});
  // A breakout page change can close one consumer and publish its replacement
  // a few hundred milliseconds later. Keep the last live track attached during
  // that bounded handoff so a custom card does not disappear (or flip to an
  // avatar) while MediaSFU is doing the pause/resume transition. The expiry is
  // deliberately short: a real camera-off publication still becomes an idle
  // card on the next settled pass.
  const streamRetentionRef = useRef(new Map());
  const STREAM_HANDOFF_GRACE_MS = 5000;
  const placeholderNames = (Array.isArray(placeholderParticipants) ? placeholderParticipants : [])
    .map((name) => String(name || '').trim())
    .filter((name, index, all) => Boolean(name) && all.indexOf(name) === index);
  const placeholderKey = placeholderNames.join('|');
  const participantOrderKey = (Array.isArray(participantOrder) ? participantOrder : [])
    .map((name) => String(name || '').trim())
    .filter(Boolean)
    .join('|');
  // Callers naturally construct this small list inline. Depend on its stable
  // semantic value rather than the array identity, otherwise every render
  // tears down the media poll and can make a live card flicker.
  const excludedProducerKey = (Array.isArray(excludeProducerIds) ? excludeProducerIds : [])
    .map((value) => String(value || '').trim())
    .filter((value, index, all) => Boolean(value) && all.indexOf(value) === index)
    .sort()
    .join('|');

  // The bag's fields are snapshots of refs the SDK reassigns, so a value read
  // once goes stale. Re-read on every publication rather than memoising.
  useEffect(() => {
    if (!ready) { setStates([]); return undefined; }
    let cancelled = false;

    const sync = async () => {
      const plannedNames = placeholderKey ? placeholderKey.split('|') : [];
      // One fresh read per pass. The bag held in props is a snapshot of refs the
      // SDK keeps reassigning, so `keepBackground` and `virtualStream` on it are
      // stale by the time a background is applied. `getCurrentParams` is the
      // live view without the republish side effect of `getUpdatedAllParams`.
      let live = parameters;
      try { live = getCurrentParams({ parameters }) || parameters; } catch (_) { live = parameters; }
      let next = [];
      try { next = listParticipantMediaStates({ parameters: live }) || []; } catch (_) { next = []; }
      // Some room publications mark the producer as host but not self. The
      // room identity is authoritative: without this normalization the host
      // monitor runs the remote resolver for its own camera and stays black.
      next = next.map((state) => (
        state?.name && state.name === live.member && !state.isSelf
          ? { ...state, isSelf: true }
          : state
      ));
      if (cancelled) return;
      let selected = typeof match === 'function' ? next.filter(match) : next;
      if (participantOrderKey) {
        const order = new Map(participantOrderKey.split('|').map((name, index) => [name, index]));
        selected = [...selected].sort((a, b) => (
          (order.get(a.name) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.name) ?? Number.MAX_SAFE_INTEGER)
        ));
      }
      const start = Math.max(0, offset);
      const end = start + maxParticipants;
      const visible = plannedNames.length
        ? plannedNames.slice(start, end).map((name) => (
          selected.find((state) => state.name === name) || plannedStateForRoom(name, live)
        ))
        : selected.slice(start, end);
      setStates(visible);

      const resolved = {};
      const preferredPage = Number.isInteger(streamPageIndex)
        && Array.isArray(live.paginatedStreams?.[streamPageIndex])
        ? live.paginatedStreams[streamPageIndex] : [];
      await Promise.all(visible.map(async (state) => {
        // Your own camera is not reported through the participants roster the
        // way a remote one is — `videoID` stays empty for yourself, so reading
        // `hasVideo` alone showed "camera off" over an avatar while the camera
        // was demonstrably on. `getLocalVideoStream` is the SDK's local-media
        // contract; it already prefers the processed virtual-background stream
        // when active, then the raw camera. `videoAlreadyOn` is only a card-state
        // hint and is never used to manufacture a renderable stream.
        if (state.isSelf) {
          try {
            // Match prepopulateUserMedia/addVideosGrid: active VB first.
            // A leftover virtualStream with keepBackground=false is not active.
            const virtual = live.keepBackground
              ? liveMediaStream(live.virtualStream, 'video', true) : null;
            const local = virtual || getLocalVideoStream({ parameters: live });
            const fallback = liveMediaStream(live.localStreamVideo, 'video', true);
            if (local || fallback) resolved[state.name] = local || fallback;
          } catch (_) { /* fall through to the identity card */ }
          return;
        }
        const producerId = state.participant?.videoID || state.participant?.videoId || '';
        // Do not treat the roster's publication lag as proof that no camera
        // exists. In the returned-UI classroom the learner was already
        // receiving the teacher's decoded track while both `hasVideo` and
        // `videoID` were briefly empty. Returning here made every resolver
        // below unreachable and left the teacher as an avatar forever. The
        // remaining lookups are ownership-bounded (exact participant name,
        // exact producer id, or a one-card singleton), so a camera-less member
        // simply resolves to no stream without stealing somebody else's feed.
        // Keep that wider recovery scoped to a monitor explicitly narrowed to
        // one participant. Ordinary multi-person grids still avoid needless
        // media lookups for members whose roster has no camera publication.
        if (!state.hasVideo && !producerId
            && !(maxParticipants === 1 && typeof match === 'function')) return;
        /*
         * Two independent attempts, and deliberately not one expression.
         *
         * `getParticipantMedia` can come back empty on a participant whose
         * consumer is demonstrably live — measured on a real room: inbound RTP
         * positive, consumer unpaused, track unmuted, and still nothing here.
         * Written as `a() || b()` inside one `try`, a *throw* from the first
         * call skipped the second entirely, so the fallback that exists for
         * exactly this case never ran and the card stayed an avatar.
         */
        let stream = null;
        // A producer-id keyed consumer is the authoritative delivered track.
        // During the measured two-up failure the SDK convenience collections
        // exposed only a 2x2 time-zero placeholder for Ada while this transport
        // still owned her decoded camera.
        try { stream = consumerStreamForProducer(live, producerId, 'video'); } catch (_) { stream = null; }
        if (isTinyPlaceholderStream(stream)) stream = null;
        // If the transport did not expose a usable track yet, consult the SDK
        // page that `generatePageContent` just selected. This is intentionally
        // after the consumer lookup: paginated entries can contain a live but
        // time-zero placeholder while the matching transport already carries
        // the decoded camera.
        if (!stream && preferredPage.length) {
          const exactPageEntry = [...preferredPage].reverse().find((entry) => {
            const entryProducer = String(entry?.producerId || entry?.videoID || '').trim();
            const entryName = String(entry?.name || '').trim();
            return (producerId && entryProducer === producerId)
              || (entryName && entryName === state.name);
          });
          const exactPageStream = liveMediaStream(exactPageEntry, 'video', true);
          if (exactPageStream && !isTinyPlaceholderStream(exactPageStream)) stream = exactPageStream;
        }
        // Prefer the SDK's producer-id keyed remote collection. During a
        // two-up cut `getParticipantMedia` briefly returned Ada's 2x2 black
        // placeholder even though the exact producer stream remained decoded
        // in `getRemoteVideoStreams`; choosing the exact producer first keeps
        // Preview, Program and the watcher on the same real track.
        if (!stream) {
          try {
            stream = remoteVideoFor(live, state, {
              strictParticipantMedia,
              excludeStreamName,
              excludeProducerIds: excludedProducerKey ? excludedProducerKey.split('|') : [],
            });
          } catch (_) { stream = null; }
        }
        if (isTinyPlaceholderStream(stream)) stream = null;
        // The SDK convenience call has its own single-stream recovery. That is
        // useful in an ordinary meeting, but ambiguous in a room containing a
        // WHIP program, so strict grids deliberately do not invoke it.
        // The SDK convenience reader assumes a complete participant object and
        // dereferences `videoID` internally. During a roster publication gap we
        // can have a named state with no participant payload; calling it then
        // produces an uncaught SDK TypeError (and can interrupt the browser's
        // media recovery). The producer/consumer and exact-name readers above
        // are sufficient until the roster payload is complete.
        if (!stream && !strictParticipantMedia && state.participant) {
          try {
            stream = await getParticipantMedia({
              parameters: live, name: state.name, id: state.participant?.id, kind: 'video',
            });
          } catch (_) { stream = null; }
        }
        if (isTinyPlaceholderStream(stream)) stream = null;
        /*
         * Last resort, and it earns its place: the SDK's prepared card.
         *
         * Measured on a real classroom — the learner's consumer for the
         * teacher's producer unpaused with a live, unmuted track, and both
         * `allVideoStreams` and `oldAllStreams` empty, so every stream reader
         * truthfully had nothing to hand back and the teacher stayed an avatar
         * for the whole class. The prepared card still carried the track. This
         * is the chat call's rule, now shared rather than re-derived.
         */
        if (!stream) {
          try {
            stream = preparedStreamForParticipant(live, {
              producerId,
              name: state.name,
              selfName: live.member,
              // Only when this grid is showing one person anyway, so there is
              // nothing it could be confused with. A strict programme grid is
              // different: the one prepared card may belong to another source,
              // so participant identity remains mandatory even in a solo shot.
              allowSingleton: maxParticipants === 1 && !strictParticipantMedia,
            });
          } catch (_) { stream = null; }
        }
        if (isTinyPlaceholderStream(stream)) stream = null;
        /* And finally the consumer itself. On this surface the SDK's prepared
         * card for a participant whose camera is on can be a `CapsuleMiniCard`
         * — an identity placeholder carrying no media — while the consumer is
         * decoding their camera. The transport is then the only place the track
         * exists, and a decoded track is not a maybe. */
        if (!stream) {
          try {
            stream = consumerStreamForProducer(
              live,
              producerId,
              'video',
            );
          } catch (_) { stream = null; }
        }
        if (isTinyPlaceholderStream(stream)) stream = null;
        // One wrapper per track, so the owned <video> keeps a single srcObject
        // instead of flashing black on every republication.
        stream = liveMediaStream(stream, 'video') || stream;
        if (stream) resolved[state.name] = stream;
        /* Why a card is an avatar rather than a picture is invisible from the
         * outside — roster empty, producer missing and consumer never delivered
         * all look identical on screen. Local builds only. */
        if (process.env.NODE_ENV !== 'production') {
          try {
            window.__capsuleGridDebug = window.__capsuleGridDebug || {};
            window.__capsuleGridDebug[state.name] = {
              label,
              hasVideo: state.hasVideo,
              videoID: state.participant?.videoID || '',
              resolved: Boolean(stream),
              // Which kind of card the SDK prepared, because an identity
              // placeholder and a video card look the same from outside.
              prepared: [
                ...(Array.isArray(live.mainGridStream) ? live.mainGridStream : []),
                ...(Array.isArray(live.otherGridStreams) ? live.otherGridStreams.flat() : []),
              ].map((el) => (typeof el?.type === 'string' ? el.type : (el?.type?.name || el?.type?.displayName || '?'))),
            };
          } catch (_) { /* ignore */ }
        }
      }));
      if (!cancelled) {
        setStreams((previous) => {
          const stable = { ...resolved };
          visible.forEach((state) => {
            // Self-view changes are intentional (VB, camera/device change),
            // not remote consumer handoffs. Never pin it to the old raw feed.
            if (state.isSelf) {
              streamRetentionRef.current.delete(state.name);
              return;
            }
            const prior = previous[state.name];
            const replacement = stable[state.name];
            const now = Date.now();
            const retained = streamRetentionRef.current.get(state.name);
            // A layout change must not replace a decoded participant track
            // merely because the SDK published another live wrapper for the
            // same producer. In a measured solo -> two-up transition, that
            // replacement decoded only the SDK's 2x2 black placeholder while
            // the already attached solo track kept delivering full frames.
            // Hold the known live track until it actually ends; a different
            // participant name still changes immediately, and an ended track
            // naturally yields to its replacement.
            if (prior && replacement && prior !== replacement) {
              // Consumer replacement is asynchronous: the new MediaStream can
              // exist before its first frame is decoded, while the old element
              // may report ended. Keep the old decoded frame for the bounded
              // handoff window in either case; otherwise a breakout/page
              // transition visibly flips to an avatar or black card.
              if (!retained || retained.stream !== prior) {
                streamRetentionRef.current.set(state.name, { stream: prior, at: now });
                stable[state.name] = prior;
              } else if (now - retained.at < STREAM_HANDOFF_GRACE_MS) {
                stable[state.name] = prior;
              } else {
                streamRetentionRef.current.set(state.name, { stream: replacement, at: now });
              }
            } else if (replacement) {
              // First attachment (or a settled replacement) becomes the new
              // baseline for any later handoff.
              streamRetentionRef.current.set(state.name, { stream: replacement, at: now });
            } else if (prior && !replacement) {
              // A consumer can report `ended` for the old wrapper just before
              // the replacement arrives. Keep the existing video element for
              // the short handoff window even in that state; Chromium retains
              // the last decoded frame, avoiding a black/avatar flash. Once the
              // grace expires, normal camera-off/room-leave state is allowed to
              // settle to its identity card.
              if (retained && retained.stream === prior && now - retained.at < STREAM_HANDOFF_GRACE_MS) {
                stable[state.name] = prior;
              } else {
                streamRetentionRef.current.delete(state.name);
              }
            }
          });
          return stable;
        });
      }
    };

    void sync();
    // Producers appear slightly after the participant does, so a short poll is
    // what turns an identity card into a live one without a re-render storm.
    const timer = setInterval(() => { void sync(); }, 2000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [parameters, ready, maxParticipants, match, offset, participantOrderKey, placeholderKey, streamPageIndex, strictParticipantMedia, excludeStreamName, excludedProducerKey]);

  useEffect(() => () => { streamRetentionRef.current.clear(); }, []);

  const displayStates = states.length
    ? states
    : placeholderNames.slice(Math.max(0, offset), Math.max(0, offset) + maxParticipants)
      .map((name) => plannedStateForRoom(name, parameters));
  const columnLimit = Math.max(1, Math.floor(Number(maxColumns) || 3));

  if ((!ready || !states.length) && !displayStates.length) {
    // A live room with nobody on this input is a real, ordinary state — say so
    // plainly. "Waiting for this SDK source" reads as broken and is our jargon.
    const message = !ready
      ? `${label} will appear when the room is ready.`
      : emptyLabel || `${label} is preparing…`;
    return (
      <div
        className={`capsule-media-grid capsule-media-grid--pending ${className}`.trim()}
        role="status"
      >
        <Video size={16} aria-hidden="true" />
        <span>{message}</span>
      </div>
    );
  }

  return (
    <div
      className={`capsule-media-grid ${className}`.trim()}
      aria-label={label}
      data-participant-count={displayStates.length}
      style={{ '--capsule-grid-columns': Math.min(displayStates.length, columnLimit) }}
    >
      {displayStates.map((state) => (
        <ParticipantCard
          key={state.participant?.id || state.name}
          state={state}
          stream={streams[state.name] || null}
          local={{
            videoAlreadyOn: parameters.videoAlreadyOn,
            audioAlreadyOn: parameters.audioAlreadyOn,
            screenAlreadyOn: parameters.screenAlreadyOn,
            shareScreenStarted: parameters.shareScreenStarted,
          }}
          connectingLabel={connectingLabel}
          connectingAriaLabel={connectingAriaLabel}
          connectingTitle={connectingTitle}
        />
      ))}
    </div>
  );
}

export default CapsuleMediaGrid;
