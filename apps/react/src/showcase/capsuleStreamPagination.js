import { generatePageContent, getCurrentParams } from 'mediasfu-reactjs';

/**
 * Keep every tile a capsule renders on the SDK's first page.
 *
 * The SDK paginates remote video and **pauses the consumers that are not on the
 * current page** — correct for its own grid, where an off-page tile is not on
 * screen, and wrong for a custom surface that lays out every seat at once. The
 * seats past the limit render as black or frozen rectangles: the stream is real,
 * the element is attached, and the consumer is deliberately paused.
 *
 * `itemPageLimit` arrives from the account, not from the client —
 * `updateRoomParametersClient` applies `data.meetingRoomParams.itemPageLimit`
 * on join — and provisioned accounts commonly carry **2**. A bidding floor of
 * four therefore had two live seats and the rest paused, which reads as a media
 * bug rather than as pagination doing exactly what it was told.
 *
 * Two ways to fix it, and applications should do both:
 *
 *  1. **Account** — raise `itemPageLimit` in the MediaSFU event settings
 *     (`meetingRoomParams`). This is the durable fix and the only one that
 *     applies before the client has joined.
 *  2. **Client** — this helper, for a surface that knows how many tiles it will
 *     draw and needs them all live regardless of the account default.
 *
 * Note `onScreenChanges` re-asserts the limit to 1 (broadcast) or 2 (chat) for
 * those two event types. Capsules run as `webinar`/`conference`, so the value
 * set here holds — but a capsule that switches to broadcast or chat must expect
 * to be overridden, and re-apply after any screen change.
 */

/** Never ask for an unbounded page: this drives how many consumers stay live. */
const MAX_PAGE_LIMIT = 24;

function liveParameters(parameters) {
  if (!parameters || typeof parameters !== 'object') return {};
  try {
    // `getUpdatedAllParams()` publishes the shared bag. This helper is called
    // from effects and imperative page transitions, so using it here can
    // re-enter the source callback while React is still settling a breakout
    // publication. The pure getter returns the freshest ref-backed bag
    // without notifying consumers.
    return getCurrentParams({ parameters }) || parameters;
  } catch (_) {
    return parameters;
  }
}

/**
 * Custom surfaces may use this only after the SDK has already authorized and
 * published the selected page. It builds the exact active-name set from that
 * page for a surface that intentionally renders outside the SDK pagination UI;
 * it must not be used to grant breakout membership or navigate a participant.
 */
export async function resumeCapsulePageVideo(parameters, page) {
  const live = liveParameters(parameters);
  if (!live || typeof live.resumePauseStreams !== 'function') return false;
  const breakoutActive = (live.breakOutRoomStarted === true || live.breakoutRoomStarted === true)
    && live.breakOutRoomEnded !== true && live.breakoutRoomEnded !== true;
  if (!breakoutActive) {
    try {
      await live.resumePauseStreams({ parameters: live });
      return true;
    } catch (_) {
      return false;
    }
  }
  const entries = Array.isArray(live.paginatedStreams?.[page])
    ? live.paginatedStreams[page] : [];
  const participants = Array.isArray(live.participants) ? live.participants : [];
  const names = [];
  const activeParticipants = participants.slice();
  const seen = new Set();
  const participantForName = (name) => participants.find((item) => [
    item?.name, item?.member, item?.displayName,
  ].some((value) => value && String(value).trim() === name));
  const participantForProducer = (producerId) => participants.find((item) => [
    item?.videoID, item?.videoId, item?.videoProducerId,
  ].some((id) => id && id === producerId));
  const ensureParticipantVideo = (name, producerId) => {
    if (!name || !producerId) return;
    const existing = activeParticipants.find((item) => [
      item?.videoID, item?.videoId, item?.videoProducerId,
    ].some((id) => id && id === producerId));
    if (existing) return;
    const byName = activeParticipants.find((item) => [
      item?.name, item?.member, item?.displayName,
    ].some((value) => value && String(value).trim() === name));
    if (byName) {
      activeParticipants[activeParticipants.indexOf(byName)] = {
        ...byName,
        videoID: byName.videoID || byName.videoId || byName.videoProducerId || producerId,
      };
      return;
    }
    activeParticipants.push({ name, videoID: producerId, videoOn: true });
  };
  const add = (value) => {
    const name = String(value || '').trim();
    if (!name || name === 'youyou' || name === 'youyouyou' || seen.has(name)) return;
    seen.add(name);
    names.push(name);
  };
  entries.forEach((entry) => {
    if (!entry || typeof entry !== 'object') return;
    const producerId = entry.producerId || entry.videoID || entry.videoId;
    const directName = String(entry.name || entry.member || entry.displayName || '').trim();
    const participant = (producerId && participantForProducer(producerId))
      || (directName && participantForName(directName));
    const name = directName || String(
      participant?.name || participant?.member || participant?.displayName || '',
    ).trim();
    add(name);
    // Breakout pagination often arrives with `{name, producerId}` before the
    // participant roster has been enriched with `videoID`. `resumePauseStreams`
    // resolves names through that roster; retain the page's producer identity
    // so the exact consumer can be resumed instead of remaining black.
    ensureParticipantVideo(name, producerId);
  });
  const activeVideoIds = activeParticipants
    .filter((participant) => names.includes(String(
      participant?.name || participant?.member || participant?.displayName || '',
    ).trim()))
    .map((participant) => participant?.videoID || participant?.videoId || participant?.videoProducerId)
    .filter(Boolean);
  const hasTransportList = Array.isArray(live.consumerTransports);
  const hasMatchingVideoTransport = !hasTransportList || live.consumerTransports.some((transport) => (
    activeVideoIds.includes(transport?.producerId) && transport?.consumer?.kind !== 'audio'
  ));
  // A page can be selected before its remote consumer transport exists. Do
  // not report success in that window: callers use `false` to perform a
  // bounded retry after the server publishes the transport.
  if (activeVideoIds.length && !hasMatchingVideoTransport) return false;
  try {
    await live.resumePauseStreams({
      parameters: { ...live, participants: activeParticipants, dispActiveNames: names },
    });
    return true;
  } catch (_) {
    try {
      await live.resumePauseStreams({
        parameters: { ...live, participants: activeParticipants, dispActiveNames: names },
      });
      return true;
    } catch (_) {
      return false;
    }
  }
}

export async function resumeCapsulePageVideoWithRetry(parameters, page, {
  attempts = 8,
  delayMs = 125,
} = {}) {
  if (!parameters || typeof parameters !== 'object'
      || typeof parameters.resumePauseStreams !== 'function') return false;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    // Let the operation resolve the freshest bag once per attempt. Resolving
    // it here and again inside the operation can consume two different
    // publication snapshots and skip the transport that just arrived.
    if (await resumeCapsulePageVideo(parameters, page)) return true;
    if (attempt + 1 < attempts) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return false;
}

/** Changes only when the SDK's visible media page may need reflowing. */
export function capsuleMediaPageKey(parameters = {}, preferredOrder = []) {
  // This function is called during React render. `getUpdatedAllParams()` is a
  // publishing SDK method, not a pure getter: calling it here writes SDK state,
  // schedules another render, and the next render calls it again. That was the
  // learner-side maximum-update-depth loop. Effects may resolve the freshest
  // bag immediately before an imperative reflow; render fingerprints must only
  // inspect the snapshot they were handed.
  const live = parameters && typeof parameters === 'object' ? parameters : {};
  const roster = Array.isArray(live.participants) ? live.participants : [];
  const breakoutRooms = Array.isArray(live.breakoutRooms) ? live.breakoutRooms : [];
  return [
    live.roomName || '', live.member || '', live.screenId || '',
    live.screenAlreadyOn === true, live.shareScreenStarted === true,
    live.whiteboardStarted === true && live.whiteboardEnded !== true,
    // MediaSFU deliberately pauses consumers outside the active breakout
    // page. A room move can therefore change which producers must be resumed
    // even when the participant roster and producer ids are identical.
    live.breakOutRoomStarted === true || live.breakoutRoomStarted === true,
    live.breakOutRoomEnded === true || live.breakoutRoomEnded === true,
    Number.isFinite(Number(live.hostNewRoom)) ? Number(live.hostNewRoom) : '',
    Number.isFinite(Number(live.memberRoom ?? live.breakOutRoom))
      ? Number(live.memberRoom ?? live.breakOutRoom) : '',
    ...breakoutRooms.flatMap((room, roomIndex) => [
      room?.id ?? room?.roomIndex ?? roomIndex,
      ...((Array.isArray(room) ? room : room?.participants) instanceof Array
        ? (Array.isArray(room) ? room : room.participants).map((participant) => (
          typeof participant === 'string'
            ? participant
            : participant?.name || participant?.member || participant?.id || ''
        ))
        : []),
    ]),
    ...(Array.isArray(preferredOrder) ? preferredOrder : []),
    ...roster.flatMap((participant) => [
      participant?.id || '', participant?.name || participant?.member || '',
      participant?.videoID || participant?.videoId || participant?.videoProducerId || '',
      participant?.audioID || participant?.audioId || participant?.audioProducerId || '',
      participant?.ScreenID || participant?.screenId || '',
      participant?.videoOn === true || participant?.VideoOn === true,
      participant?.ScreenOn === true,
    ]),
  ].map(String).join('|');
}

/**
 * Raise the page limit to cover `wanted` tiles, and re-run the SDK's layout so
 * consumers already paused are resumed.
 *
 * Setting the number alone changes nothing that is already paused — the SDK
 * pauses and resumes inside its own layout pass, so one has to be asked for.
 * Returns true when a change was actually applied.
 */
export async function ensureCapsulePageLimit(parameters, wanted, {
  reflow = false,
  preferredBreakoutRoom = null,
} = {}) {
  const target = Math.min(MAX_PAGE_LIMIT, Math.max(1, Math.trunc(Number(wanted) || 0)));
  if (!parameters || typeof parameters !== 'object' || target <= 1) return false;

  // Work from the SDK's own freshest bag where it offers one: the fields here
  // are snapshots of refs it reassigns, so a held copy can report a stale limit
  // and make this a no-op forever.
  let live = liveParameters(parameters);

  const current = Number(live.itemPageLimit);
  const alreadyLargeEnough = Number.isFinite(current) && current >= target;
  if (!alreadyLargeEnough) {
    if (typeof live.updateItemPageLimit !== 'function') return false;
    try {
      live.updateItemPageLimit(target);
    } catch (_) {
      return false;
    }
  } else if (!reflow) {
    return false;
  }

  // `reorderStreams` rather than `onScreenChanges`: the latter re-asserts the
  // limit for broadcast and chat, which would undo the line above.
  try {
    await live.reorderStreams?.({ add: false, screenChanged: true, parameters: live });
  } catch (_) {
    // The layout pass is best-effort — the raised limit still applies to the
    // next one the SDK runs on its own.
  }
  // `reorderStreams` writes the rebuilt pagination into refs. The bag handed
  // to this helper is a snapshot, so using it below can activate the old page
  // and leave a newly joined consumer live-but-muted. Resolve the SDK bag
  // again after the write before selecting page zero.
  live = liveParameters(live);
  // `reorderStreams` rebuilds pagination, but it does not guarantee that the
  // rebuilt current page is displayed. Preserve MediaSFU's active breakout:
  // forcing page zero here made the host's Group view and the SDK's resumed
  // consumer page fight each other after every roster publication, producing
  // rapidly flipping/black tiles. The room assignment is authoritative; for
  // an ordinary class this still resolves to page zero.
  const hostRoom = Number(live.hostNewRoom);
  // `changeVids` publishes the learner's computed room through `memberRoom`.
  // `breakOutRoom` is not consistently populated, so treating its absence as
  // a host made every learner follow the room the teacher happened to visit.
  const participantRoom = Number(live.memberRoom ?? live.breakOutRoom);
  const localIsHost = String(live.islevel ?? live.isLevel ?? live.level ?? '') === '2';
  const preferredRoom = Number(preferredBreakoutRoom);
  const hasPreferredRoom = preferredBreakoutRoom !== null
    && Number.isInteger(preferredRoom) && preferredRoom >= -1;
  const activeBreakoutRoom = hasPreferredRoom
    ? preferredRoom
    : localIsHost || !Number.isInteger(participantRoom) || participantRoom < 0
      ? Number.isInteger(hostRoom) && hostRoom >= 0 ? hostRoom : -1
      : Number.isInteger(participantRoom) && participantRoom >= 0 ? participantRoom : -1;
  const breakoutActive = (live.breakOutRoomStarted === true || live.breakoutRoomStarted === true)
    && live.breakOutRoomEnded !== true && live.breakoutRoomEnded !== true;
  const mainRoomsLength = Math.max(0, Number(live.mainRoomsLength) || 0);
  const currentPage = Math.max(0, Number(live.currentUserPage) || 0);
  const page = breakoutActive
    ? activeBreakoutRoom >= 0 ? mainRoomsLength + activeBreakoutRoom : 0
    : currentPage;
  if (Array.isArray(live.paginatedStreams?.[page])) {
    try {
      await generatePageContent({
        page,
        parameters: live,
        breakRoom: breakoutActive ? activeBreakoutRoom : -1,
        inBreakRoom: breakoutActive && activeBreakoutRoom >= 0,
      });
    } catch (_) {
      // A later SDK publication can still complete the same transition.
    }
  }
  // Page activation also updates the display-name and consumer sets consumed
  // by `resumePauseStreams`; do not resume against the pre-activation snapshot.
  live = liveParameters(live);
  // A custom non-breakout surface may need one explicit resume after its own
  // page-capacity reflow. Breakout membership/navigation remains server- and
  // SDK-owned and is deliberately excluded by the classroom caller.
  await resumeCapsulePageVideoWithRetry(live, page);
  return true;
}

/**
 * How many tiles a bidding floor draws: the seats, plus the auctioneer, plus
 * the local participant's own publication.
 */
export function auctionFloorTileCount(maxBidderSeats) {
  return Math.max(1, Math.trunc(Number(maxBidderSeats) || 0)) + 2;
}
