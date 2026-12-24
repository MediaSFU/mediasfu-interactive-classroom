import {
  applyVirtualBackground,
  getCurrentParams,
  clearVirtualBackground,
  createRoomPoll,
  endRoomPoll,
  getBreakoutState,
  getMediaPermissions,
  getPendingApprovals,
  getPollState,
  respondToRequests,
  getVirtualBackgroundState,
  getWhiteboardState,
  respondToParticipantRequest,
  setBreakoutRooms,
  setRoomMediaPolicy,
  startWhiteboard,
  stopBreakoutRooms,
  stopWhiteboard,
  voteInRoomPoll,
} from 'mediasfu-reactjs';
import { CLASSROOM_WHITEBOARD_LEARNER_CAPACITY, effectiveClassroomItemPageLimit } from './classroomCapacity';

/**
 * One place where the classroom's teaching features meet the real room.
 *
 * Every function here reaches the SDK's headless helpers, which reach the room
 * socket. Nothing is simulated: a poll opened here is a poll every learner
 * sees, breakout rooms move people, and the whiteboard session really starts.
 *
 * The one rule this file exists to enforce: **when there is no room, say so.**
 * The previous version of this page answered every press with local state and
 * a sentence explaining that nothing had happened, which taught readers the
 * opposite of what MediaSFU does. An action with nowhere to go now refuses and
 * names what is missing.
 */

export const NO_ROOM = 'Start the class first — these controls act on a real room.';
export const HOST_ONLY = 'Only the teacher can do this.';

const CLASSROOM_PARTICIPANT_COLLECTIONS = [
  'allMembers', 'members', 'allParticipants', 'participantsAll', 'participants',
];

/**
 * Return the full room roster with the current page's records winning.
 * MediaSFU may narrow `participants` to the active media page while preserving
 * everybody in `allMembers`; collaboration controls must follow attendance,
 * not whichever cameras happen to be on the current page.
 */
export function classroomParticipants(parameters = {}) {
  const byIdentity = new Map();
  CLASSROOM_PARTICIPANT_COLLECTIONS.forEach((key) => {
    const entries = Array.isArray(parameters[key]) ? parameters[key] : [];
    entries.forEach((participant) => {
      if (!participant || typeof participant !== 'object') return;
      const name = String(participant.name || participant.member || '').trim();
      const identity = name ? `name:${name.toLocaleLowerCase()}` : `id:${participant.id || ''}`;
      if (identity === 'id:') return;
      byIdentity.set(identity, { ...(byIdentity.get(identity) || {}), ...participant });
    });
  });
  return [...byIdentity.values()];
}

/** The signing avatar joins as one more participant. It is a helper, not a learner. */
export const SIGNING_AVATAR_NAME = 'capsign';

export function isSigningAvatar(participant) {
  const name = typeof participant === 'string' ? participant : participant?.name;
  return String(name || '').trim().toLowerCase() === SIGNING_AVATAR_NAME;
}

/** The classroom's own poll. Kept short so the result is readable on a card. */
export const CLASSROOM_POLL = Object.freeze({
  question: 'Which loop stabilizes a system?',
  options: Object.freeze(['Balancing loop', 'Reinforcing loop', 'Delay only']),
});

/** The three groups the lesson plan splits into. */
export const CLASSROOM_GROUPS = Object.freeze([
  Object.freeze({ id: 'A', title: 'Feedback map' }),
  Object.freeze({ id: 'B', title: 'Risk signals' }),
  Object.freeze({ id: 'C', title: 'Debrief' }),
]);

/** Backgrounds are read from a canvas we draw, so nothing is fetched. */
export function drawClassroomBackground(label, colors) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
  gradient.addColorStop(0, colors[0]);
  gradient.addColorStop(1, colors[1]);
  context.fillStyle = gradient;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = 'rgba(255,255,255,.16)';
  for (let x = 0; x < canvas.width; x += 80) context.fillRect(x, 0, 2, canvas.height);
  context.fillStyle = 'rgba(255,255,255,.82)';
  context.font = '600 44px system-ui, sans-serif';
  context.fillText(label, 64, canvas.height - 64);
  return canvas;
}

export const CLASSROOM_BACKGROUNDS = Object.freeze([
  Object.freeze({ id: 'lecture', label: 'Lecture hall', colors: ['#0f3b52', '#08131f'] }),
  Object.freeze({ id: 'studio', label: 'Quiet studio', colors: ['#123f36', '#08131f'] }),
  Object.freeze({ id: 'library', label: 'Library', colors: ['#3a2b52', '#0b1220'] }),
]);

/** True only when the bag describes a room that can actually be acted on. */
export function isRoomActionable(parameters) {
  return Boolean(parameters
    && parameters.validated === true
    && parameters.socket
    && typeof parameters.socket.emit === 'function'
    && parameters.roomName);
}

/**
 * Everything the teaching panels need, read through the SDK's own readers so
 * the classroom never re-derives these rules itself.
 *
 * **Refreshed, not remembered.** The bag from `updateSourceParameters` is a
 * snapshot of refs the SDK keeps reassigning, and it only republishes on a few
 * specific events — so poll tallies, whiteboard state and breakout state all go
 * stale in it within seconds. A vote cast by a learner reached the room and
 * simply never appeared on the teacher's screen.
 *
 * `getCurrentParams()` is the SDK's answer: the same value as
 * `getUpdatedAllParams()` **without** its republish side effect, and documented
 * as safe from a render, a handler or a polling loop. Everything below reads
 * through it. (Note the two names differ by one word and behave very
 * differently — the other one loops you.)
 */
export function readClassroomFeatures(parameters) {
  const ready = isRoomActionable(parameters);
  const source = ready ? getCurrentParams({ parameters }) : {};
  const polls = getPollState({ parameters: source });
  // The current-poll pointer can lag behind the authoritative history update
  // on endPoll. Reconcile by room poll ID, not by question or storage ID.
  const historyMatch = polls.active && polls.polls.find((entry) => (
    classroomPollId(entry) === classroomPollId(polls.active)
  ));
  const activePoll = historyMatch && isFinishedClassroomPoll(historyMatch)
    ? null : polls.active;
  const sdkBreakout = getBreakoutState({ parameters: source });
  const memberName = typeof source.member === 'string' ? source.member : '';
  const isHost = String(source.islevel || '') === '2';
  const roomForMember = (sdkBreakout.rooms || []).findIndex((room) => {
    const occupants = Array.isArray(room)
      ? room : room?.participants || room?.members || room?.users || [];
    return occupants.some((occupant) => (
      String(occupant?.name || occupant?.member || occupant || '') === memberName
    ));
  });
  return {
    ready,
    isHost,
    member: memberName,
    participants: classroomParticipants(source),
    // Room messages carry the classroom's small versioned fallback protocol.
    // Keep the live array available so a host close signal can correct an SDK
    // poll snapshot that is left at `active` on a participant client.
    messages: Array.isArray(source.messages) ? source.messages : [],
    poll: activePoll,
    polls: polls.polls,
    /**
     * The poll worth showing, which is not always an open one.
     *
     * `getPollState().active` returns a poll only while its status is "active",
     * so the moment a teacher closed a question it disappeared from both
     * screens — no result, no breakdown, nothing to say it had happened. The
     * class answered and then the question simply vanished.
     *
     * Falling back to the most recent poll keeps the outcome on screen after
     * the vote, which is the part everybody was waiting for.
     */
    displayPoll: activePoll || lastFinishedPoll(polls.polls),
    backgroundModalVisible: source.isBackgroundModalVisible === true,
    autoClickBackground: source.autoClickBackground === true,
    /**
     * Hands up, waiting for an answer.
     *
     * A learner in an "ask me first" room presses "Ask to turn camera on" and
     * the room records a request — and nothing anywhere showed it to the
     * teacher, who had no control to approve it. The learner waited on a
     * decision nobody could make. This is the list that was missing.
     */
    requests: Array.isArray(source.requestList) ? source.requestList : [],
    whiteboard: getWhiteboardState({ parameters: source }),
    // The SDK's `currentRoom` reads `hostNewRoom`, which is not populated for
    // every participant path. The room roster is the authoritative assignment
    // and remains available to all learners, so derive the index from it when
    // the direct field is absent.
    breakout: {
      ...sdkBreakout,
      // `hostNewRoom` is a host-only navigation cursor. Learners must follow
      // their own server assignment, never the group the teacher is visiting.
      currentRoom: isHost && sdkBreakout.currentRoom >= 0 ? sdkBreakout.currentRoom : roomForMember,
    },
    background: getVirtualBackgroundState({ parameters: source }),
    // What this person may turn on right now, and why not when they may not.
    // Read from the SDK rather than re-derived: it evaluates the same gates
    // `clickAudio`/`clickVideo` do — audio-only rooms, recording locks, host
    // restrictions, focus mode, and the room policy — in the same order.
    permissions: getMediaPermissions({ parameters: source }),
    // The teacher's queue: hands raised, and anyone held before joining.
    approvals: getPendingApprovals({ parameters: source }),
    // The room-wide rule currently in force, so the teacher's control can show
    // its actual state instead of a remembered one.
    policy: {
      audio: source.audioSetting || 'allow',
      video: source.videoSetting || 'allow',
    },
  };
}

/**
 * A bounded fingerprint of room state that the Classroom surfaces can draw.
 *
 * MediaSFU updates much of its parameter bag in place, so consumers need a
 * small periodic read. The old implementation converted every read into a
 * full React render even when the room was idle. Keeping this fingerprint here
 * lets host and learner refresh only when a visible room fact has changed,
 * without serializing streams, sockets, tracks or other large/cyclic objects.
 */
export function classroomLiveFeatureSignature(parameters) {
  let features;
  try { features = readClassroomFeatures(parameters); } catch (_) { return 'unavailable'; }
  const primitiveVotes = (votes) => {
    if (Array.isArray(votes)) return votes.map((value) => (
      value && typeof value === 'object'
        ? Object.keys(value).sort().map((key) => `${key}:${String(value[key])}`)
        : String(value)
    ));
    if (votes && typeof votes === 'object') {
      return Object.keys(votes).sort().map((key) => `${key}:${String(votes[key])}`);
    }
    return [];
  };
  const polls = (features.polls || []).map((poll) => [
    poll?._id || poll?.id || poll?.question || '',
    poll?.status || '',
    primitiveVotes(poll?.voters || poll?.votes || poll?.results),
    (poll?.options || []).map((option) => (
      option && typeof option === 'object'
        ? [option.text || option.option || option.label || '', option.votes ?? option.count ?? '']
        : String(option)
    )),
  ]);
  const participants = (features.participants || []).map((participant) => [
    participant?.name || participant?.member || '',
    participant?.videoID || participant?.videoId || '',
    participant?.audioID || participant?.audioId || '',
    participant?.ScreenID || participant?.screenID || participant?.screenId || '',
    participant?.muted === true,
    participant?.breakRoom ?? participant?.breakoutRoom ?? '',
  ]);
  const requests = (features.requests || []).map((request) => [
    request?.id || request?._id || request?.name || request?.member || '',
    request?.type || request?.kind || request?.icon || '',
  ]);
  const whiteboard = features.whiteboard || {};
  const breakout = features.breakout || {};
  const background = features.background || {};
  const permissions = features.permissions || {};
  const roomMessages = (features.messages || []).slice(-6).map((entry) => [
    entry?.sender || entry?.member || '',
    String(entry?.message || '').slice(0, 512),
  ]);
  return JSON.stringify({
    ready: features.ready,
    member: features.member,
    participants,
    polls,
    requests,
    roomMessages,
    whiteboard: [
      whiteboard.active === true,
      whiteboard.started === true,
      whiteboard.ended === true,
      Array.isArray(whiteboard.users) ? whiteboard.users.map((user) => user?.name || user) : [],
      Array.isArray(whiteboard.shapes) ? whiteboard.shapes.length : 0,
    ],
    breakout: [
      breakout.active === true,
      breakout.currentRoom ?? -1,
      (breakout.rooms || []).map((room) => [
        room?.id || room?.name || '',
        (Array.isArray(room) ? room : room?.participants || room?.members || room?.users || [])
          .map((member) => member?.name || member?.member || member),
      ]),
    ],
    background: [background.active === true, background.id || background.name || background.type || '', features.backgroundModalVisible, features.autoClickBackground],
    policy: [features.policy?.audio || '', features.policy?.video || ''],
    permissions: [
      permissions.microphone?.allowed ?? permissions.microphone?.canEnable ?? '',
      permissions.camera?.allowed ?? permissions.camera?.canEnable ?? '',
      permissions.microphone?.reason || '',
      permissions.camera?.reason || '',
    ],
  });
}

/** The three answers a teacher can give to "may learners turn things on?". */
export const CLASSROOM_MEDIA_POLICIES = Object.freeze([
  Object.freeze({
    id: 'approval',
    label: 'Ask me first',
    detail: 'Learners ask for camera or microphone access — requests appear below.',
  }),
  Object.freeze({
    id: 'allow',
    label: 'Anyone can join in',
    detail: 'Learners turn their own camera and microphone on whenever they want.',
  }),
  Object.freeze({
    id: 'disallow',
    label: 'Listen only',
    detail: 'Learners watch and listen. Nobody can turn a camera or microphone on.',
  }),
]);

/**
 * Set the room-wide rule for learner camera and microphone.
 *
 * This is the *rule*, not a one-off: muting one person is `muteParticipant`,
 * whereas `'approval'` here means everybody must ask from now on. The SDK
 * requires all four policy values on every call and fills the two this
 * classroom does not expose from current state, so setting one cannot blank
 * the others.
 */
export function setClassroomMediaPolicy(parameters, policy) {
  return act(parameters, (live) => setRoomMediaPolicy({
    parameters: live, audio: policy, video: policy,
  }));
}

/** Answer one raised hand. */
export function respondToClassroomRequest(parameters, requestId, approve) {
  return act(parameters, (live) => respondToParticipantRequest({
    parameters: live, requestId, approve,
  }));
}

// The same rule serves a learner, a contributor and a bidder, so it lives in a
// neutral module rather than in this classroom's feature file.
export { describeMediaControl } from './capsuleMediaPermissions';

/**
 * Several SDK helpers never fail. `handleVotePoll` sends the vote, reads the
 * server's `{ success, reason }` acknowledgement — and then reports it by
 * calling `showAlert`, resolving successfully either way. So
 * `voteInRoomPoll` returns `{ ok: true }` for a vote the server refused, and a
 * page that trusts the return value tells a learner "your answer is in" when it
 * is not.
 *
 * `showAlert` is the real result channel. This installs a capturing one for the
 * length of the call and lets a danger alert overrule the return value.
 */
async function actCapturingAlerts(live, run) {
  let refusal = '';
  const capture = ({ message, type } = {}) => {
    if (type === 'danger' && message && !refusal) refusal = message;
  };
  const result = await run({ ...live, showAlert: capture });
  // The acknowledgement arrives on the socket, a tick or two after the emit.
  await new Promise((resolve) => { setTimeout(resolve, 400); });
  if (refusal) return { ok: false, error: refusal };
  return result;
}

/** Every action funnels through here so "no room" can never be mistaken for done. */
async function act(parameters, run, { hostOnly = false } = {}) {
  if (!isRoomActionable(parameters)) return { ok: false, error: NO_ROOM };
  // Act on fresh values, not on the snapshot this component last rendered with.
  const live = getCurrentParams({ parameters });
  if (hostOnly && String(live.islevel || '') !== '2') return { ok: false, error: HOST_ONLY };
  try {
    const result = await run(live);
    if (result && typeof result === 'object') {
      return { ok: result.ok === true, error: result.ok === true ? '' : (result.error || 'That did not go through.') };
    }
    return { ok: true, error: '' };
  } catch (error) {
    return { ok: false, error: error?.message || 'That did not go through.' };
  }
}

export function openClassroomPoll(parameters, poll = CLASSROOM_POLL) {
  const question = String(poll?.question || '').trim();
  const options = (Array.isArray(poll?.options) ? poll.options : [])
    .map((option) => String(option || '').trim())
    .filter(Boolean);
  if (!question) return Promise.resolve({ ok: false, error: 'Write a question before opening the poll.' });
  if (options.length < 2) return Promise.resolve({ ok: false, error: 'Add at least two answers before opening the poll.' });
  if (new Set(options.map((option) => option.toLocaleLowerCase())).size !== options.length) {
    return Promise.resolve({ ok: false, error: 'Each poll answer needs to be different.' });
  }
  return act(parameters, (live) => createRoomPoll({
    parameters: live,
    question,
    options,
    type: 'custom',
  }), { hostOnly: true });
}

/**
 * The id the room service actually keys a poll on.
 *
 * A poll carries both a storage `_id` and the room's own `id` — "001" for the
 * first poll of a class — and only the second one means anything to the server:
 * `votePoll` matches on `poll_id`. Sending `_id` was accepted by the client,
 * emitted, and then silently ignored, because the emit is fire-and-forget and
 * an unmatched poll never acknowledges. The visible result was a learner told
 * "Your answer is in" while every tally stayed at 0% on both sides — the worst
 * shape of bug, since nothing anywhere reports an error.
 *
 * The SDK's own PollModal votes with `poll.id`. This follows it, and keeps
 * `_id` only as a fallback for a shape that has no `id` at all.
 */
export function classroomPollId(poll) {
  if (!poll) return '';
  return String(poll.id || poll._id || '');
}

export function voteInClassroomPoll(parameters, pollId, optionIndex) {
  return act(parameters, (live) => actCapturingAlerts(live,
    (watched) => voteInRoomPoll({ parameters: watched, pollId, optionIndex })));
}

export function closeClassroomPoll(parameters, pollId) {
  return act(parameters, (live) => endRoomPoll({ parameters: live, pollId }), { hostOnly: true });
}

/**
 * `canStartWhiteboard` starts as `false` and is set to `true` by exactly one
 * thing in the whole SDK: `ConfigureWhiteboardModal`'s save handler. Nothing
 * else ever flips it. So the headless `startWhiteboard` helper — which refuses
 * unless `canStart` is true — can never succeed in a headless app, and answers
 * "You are not allowed to start the whiteboard" on a room where the host plainly
 * is allowed.
 *
 * The modal's own rule is one line: the people picked to draw must not exceed
 * the room's limit. That is replicated here, and the flag set the same way the
 * modal sets it, before asking the SDK to start.
 */
export function openClassroomWhiteboard(parameters, selectedNames = []) {
  return act(parameters, (live) => {
    const limit = effectiveClassroomItemPageLimit(live);
    const hostName = String(live.member || '').trim();
    const roster = classroomParticipants(live)
      .filter((participant) => typeof participant?.name === 'string' && participant.name.trim());
    const byName = new Map(roster.map((participant) => [participant.name.trim(), participant]));
    const chosen = [...new Set(selectedNames.map((name) => String(name || '').trim()).filter(Boolean))];
    const learnerLimit = Math.min(CLASSROOM_WHITEBOARD_LEARNER_CAPACITY, Math.max(0, limit - 1));
    if (chosen.length > learnerLimit) return { ok: false, error: `Choose no more than ${learnerLimit} learners; the teacher is included in the board limit.` };
    if (chosen.some((name) => name === hostName || !byName.has(name))) {
      return { ok: false, error: 'One of those learners is no longer in the class. Review the live roster and try again.' };
    }
    // Match ModernConfigureWhiteboardModal's wire contract exactly. The host
    // owns a reserved server-side slot and is deliberately excluded from the
    // emitted `whiteboardUsers`; sending host + learners can be silently
    // ignored by media nodes that apply the reserved slot themselves.
    const users = chosen.map((name) => byName.get(name))
      .map((participant) => ({ name: participant.name, useBoard: true }));
    if (typeof live.updateCanStartWhiteboard === 'function') live.updateCanStartWhiteboard(true);
    if (typeof live.updateWhiteboardUsers === 'function') live.updateWhiteboardUsers(users);
    return startWhiteboard({ parameters: { ...live, canStartWhiteboard: true }, users });
  }, { hostOnly: true });
}

export function closeClassroomWhiteboard(parameters) {
  return act(parameters, (live) => stopWhiteboard({ parameters: live }), { hostOnly: true });
}

/**
 * How many groups this class can actually be split into.
 *
 * You cannot have more groups than people: three groups and two learners means
 * an empty room, which the SDK will accept and the class will not. The server
 * checks host level and room readiness (`setBreakoutRooms` refuses a non-host
 * and an unready socket) but it does not check that the split makes sense — so
 * the number of groups offered grows with attendance rather than being fixed at
 * three and failing later.
 */
export function availableClassroomGroups(parameters, groups = CLASSROOM_GROUPS) {
  const source = parameters && typeof parameters === 'object' ? parameters : {};
  const member = typeof source.member === 'string' ? source.member : '';
  const learners = classroomParticipants(source)
    .filter((participant) => typeof participant?.name === 'string' && participant.name && participant.name !== member)
    .filter((participant) => !isSigningAvatar(participant))
    .length;
  return Math.max(0, Math.min(groups.length, learners));
}

/**
 * Splits whoever is in the room across the lesson's groups, round-robin — into
 * as many groups as there are people to fill them.
 * The teacher is left out: a host who lands in a breakout room leaves the main
 * class unattended.
 */
export function planClassroomGroups(parameters, groups = CLASSROOM_GROUPS) {
  const source = parameters && typeof parameters === 'object' ? parameters : {};
  const member = typeof source.member === 'string' ? source.member : '';
  const learners = classroomParticipants(source)
    .map((participant) => participant?.name)
    .filter((name) => typeof name === 'string' && name && name !== member && !isSigningAvatar(name));
  const usable = availableClassroomGroups(parameters, groups);
  // Every planned group has somebody in it. Planning three and filling one is
  // how a class ends up with two empty rooms and a confused teacher.
  return groups.map((_, index) => (index < usable
    ? learners.filter((_name, learnerIndex) => learnerIndex % usable === index)
      .map((name) => ({ name, breakRoom: index }))
    : []));
}

export function startClassroomGroups(parameters, groups = CLASSROOM_GROUPS) {
  const planned = planClassroomGroups(parameters, groups);
  // Send only the groups that have somebody in them. `setBreakoutRooms` accepts
  // empty rooms without complaint, so the check has to be here.
  const rooms = planned.filter((room) => room.length > 0);
  if (!rooms.length) {
    return Promise.resolve({
      ok: false,
      error: 'Nobody has joined yet, so there is no one to put in a group.',
    });
  }
  return act(parameters, (live) => setBreakoutRooms({
    parameters: live,
    rooms,
    newParticipantAction: 'autoAssignNewRoom',
  }), { hostOnly: true });
}

export function stopClassroomGroups(parameters) {
  return act(parameters, (live) => stopBreakoutRooms({ parameters: live }), { hostOnly: true });
}

/**
 * Moves the teacher's receiver between the main class and a live breakout.
 *
 * This is the same room event used by MediaSFU's own Pagination component. A
 * headless interface must emit it itself; filtering cards without changing the
 * server-side host room would leave the selected learners' consumers paused.
 */
export function visitClassroomBreakout(parameters, roomIndex = -1) {
  return act(parameters, async (live) => {
    const breakout = getBreakoutState({ parameters: live });
    const rooms = Array.isArray(breakout.rooms) ? breakout.rooms : [];
    const target = Number(roomIndex);
    if (!Number.isInteger(target) || target < -1 || target >= rooms.length) {
      return { ok: false, error: 'That breakout group is not available.' };
    }
    const previous = Number.isInteger(breakout.currentRoom) ? breakout.currentRoom : -1;
    // Breakout membership and media visibility are server-owned. Do not
    // generate a page or resume consumers before this event: the host is not
    // entitled to receive the target room's media until the media server has
    // accepted the room transition. MediaSFU's breakout event handler then
    // updates hostNewRoom and runs its normal onScreenChanges reflow.
    if (previous === target) return { ok: false, error: 'You are already viewing that group.' };
    live.socket.emit('updateHostBreakout', {
      ...(previous >= 0 ? { prevRoom: previous } : {}),
      newRoom: target,
      roomName: live.roomName,
    });
    return { ok: true, error: '' };
  }, { hostOnly: true });
}

export function applyClassroomBackground(parameters, background) {
  // Camera first. It is the reason a reader will actually hit, and the one they
  // can do something about; a browser that cannot draw is the rarer, later no.
  if (parameters?.videoAlreadyOn !== true) {
    return Promise.resolve({ ok: false, error: 'Turn your camera on first — a background needs a picture to sit behind.' });
  }
  const image = drawClassroomBackground(background.label, background.colors);
  if (!image) return Promise.resolve({ ok: false, error: 'This browser cannot prepare a background.' });
  return act(parameters, (live) => applyVirtualBackground({ parameters: live, image, publish: true }));
}

export function clearClassroomBackground(parameters) {
  return act(parameters, (live) => clearVirtualBackground({ parameters: live }));
}

/** The most recently finished poll, for showing a result after the vote. */
function isFinishedClassroomPoll(poll) {
  const status = String(poll?.status || '').toLowerCase();
  return Boolean(status) && status !== 'active';
}

function lastFinishedPoll(polls) {
  if (!Array.isArray(polls) || !polls.length) return null;
  for (let index = polls.length - 1; index >= 0; index -= 1) {
    const candidate = polls[index];
    if (candidate && Array.isArray(candidate.options)
      && isFinishedClassroomPoll(candidate)) return candidate;
  }
  return null;
}

/**
 * What a given person should see of a poll, and when.
 *
 * A learner was shown the tally the whole time — every option rendered as a
 * result bar with a percentage, before they had answered anything. That is not
 * a ballot, it is a scoreboard, and it does two harmful things at once: there is
 * nothing obvious to press, and the counts on screen tell you how everyone else
 * has already voted. People answer differently when they can see the running
 * total, which is why real polls do not show it.
 *
 * So: choices while it is open and you have not answered; your own answer once
 * you have; the breakdown when the teacher closes it. The teacher sees the
 * tally throughout — running a poll is the one job that needs it.
 *
 * Match ModernPollModal: only "active" accepts votes. Completed polls can use
 * "inactive", "ended", or another non-active status.
 * `voters` maps a participant to the option index they chose.
 */
export function readPollView(poll, { member = '', isHost = false } = {}) {
  const results = readPollResults(poll);
  const status = String(poll?.status || '').toLowerCase();
  const open = Boolean(poll) && status === 'active';

  const voters = poll?.voters && typeof poll.voters === 'object' ? poll.voters : {};
  const raw = member ? voters[member] : undefined;
  const votedIndex = Number.isInteger(raw) ? raw : null;

  return Object.freeze({
    poll: poll || null,
    open,
    results,
    votedIndex,
    hasVoted: votedIndex !== null,
    // The teacher is running it; a learner earns the numbers by finishing.
    showResults: Boolean(poll) && (isHost || !open),
    canVote: Boolean(poll) && open && votedIndex === null,
    totalVotes: results.reduce((sum, entry) => sum + entry.votes, 0),
  });
}

/** Percentages for a live poll, from the SDK's own vote counts. */
export function readPollResults(poll) {
  const options = Array.isArray(poll?.options) ? poll.options : [];
  const votes = Array.isArray(poll?.votes) ? poll.votes : [];
  const total = votes.reduce((sum, count) => sum + (Number(count) || 0), 0);
  return options.map((option, index) => ({
    option,
    votes: Number(votes[index]) || 0,
    percentage: total > 0 ? Math.round(((Number(votes[index]) || 0) / total) * 100) : 0,
  }));
}
