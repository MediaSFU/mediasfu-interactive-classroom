import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioGrid, getBreakoutState, getCurrentParams, getScreenShareStream, listParticipantMediaStates, Whiteboard } from 'mediasfu-reactjs';
import { MonitorUp, PanelsTopLeft, Mic, Video, VideoOff } from 'lucide-react';
import { CapsuleMediaGrid } from './CapsuleMediaGrid';
import { consumerStreamForProducer } from './capsulePreparedMedia';
import { isSigningAvatar } from './classroomLiveFeatures';
import './ClassroomMediaProjection.css';
import { useClassroomBreakoutPage } from './classroomBreakoutPage';

const NON_CAMERA_PATTERN = /\b(?:screen|screenshare|screen-share|share|whiteboard|board|canvas)\b/i;
const WHITEBOARD_PATTERN = /\b(?:whiteboard|board|canvas)\b/i;
const SCREEN_PATTERN = /\b(?:screen|screenshare|screen-share|share)\b/i;

function validElements(value) {
  return Array.isArray(value) ? value.filter(React.isValidElement) : [];
}

function normalized(value) {
  return String(value || '').trim().toLowerCase();
}

function firstValue(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '') || '';
}

function participantEntries(parameters = {}) {
  const entries = [
    'participants', 'participantsAll', 'allParticipants', 'members', 'allMembers',
  ].flatMap((key) => (Array.isArray(parameters[key]) ? parameters[key] : []));
  const seen = new Set();
  return entries.filter((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    const key = entry?.id || entry?.member || entry?.name || entry?.username || entry?.userName;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function roleText(participant) {
  return [
    participant?.role,
    participant?.userRole,
    participant?.participantRole,
    participant?.type,
    participant?.level,
    participant?.participantType,
    participant?.islevel,
  ].filter(Boolean).join(' ').toLowerCase();
}

function isInstructor(participant) {
  const text = roleText(participant);
  return String(firstValue(participant?.islevel, participant?.isLevel, participant?.level)) === '2'
    || participant?.isInstructor === true
    || participant?.isHost === true
    || participant?.isTeacher === true
    || /\b(?:instructor|teacher|host|facilitator)\b/.test(text);
}

function participantName(participant) {
  return firstValue(
    participant?.name,
    participant?.displayName,
    participant?.member,
    participant?.username,
    participant?.userName,
    participant?.user?.name,
  );
}

function participantProducerId(participant, kind) {
  const value = kind === 'video'
    ? firstValue(participant?.videoID, participant?.videoId, participant?.videoProducerId)
    : firstValue(participant?.audioID, participant?.audioId, participant?.audioProducerId);
  return typeof value === 'object' ? firstValue(value?.id, value?.producerId) : value;
}

function validProducerId(value) {
  return typeof value === 'string' && value.length > 3 && value.toLowerCase() !== 'none';
}

/**
 * Resolve the classroom's teaching role from MediaSFU participant metadata.
 * `islevel=2` and explicit role flags are preferred; a local host identity is
 * used only when the SDK has not published the participant list yet.
 */
export function resolveClassroomInstructor(parameters = {}) {
  const entries = participantEntries(parameters);
  const explicit = entries.find(isInstructor);
  if (explicit) return Object.freeze({ participant: explicit, resolution: 'instructor-role' });
  if (String(firstValue(parameters.islevel, parameters.isLevel, parameters.level)) === '2' && parameters.member) {
    return Object.freeze({
      participant: { name: parameters.member, islevel: '2' },
      resolution: 'local-host-role',
    });
  }
  return Object.freeze({ participant: null, resolution: 'instructor-unresolved' });
}

/** Resolve a learner without mistaking the instructor for a learner card. */
export function resolveClassroomLearner(parameters = {}) {
  const entries = participantEntries(parameters);
  const local = entries.find((entry) => (
    participantName(entry) && normalized(participantName(entry)) === normalized(parameters.member) && !isInstructor(entry)
  ));
  if (local) return Object.freeze({ participant: local, resolution: 'local-learner' });
  const learner = entries.find((entry) => !isInstructor(entry));
  if (learner) return Object.freeze({ participant: learner, resolution: 'learner-role' });
  if (parameters.member && String(firstValue(parameters.islevel, parameters.isLevel, parameters.level)) !== '2') {
    return Object.freeze({ participant: { name: parameters.member }, resolution: 'local-learner-role' });
  }
  return Object.freeze({ participant: null, resolution: 'learner-unresolved' });
}

function elementText(element) {
  const props = element?.props || {};
  const componentName = typeof element?.type === 'string'
    ? element.type
    : firstValue(element?.type?.displayName, element?.type?.name);
  const childText = Array.isArray(props.children)
    ? props.children.filter((child) => typeof child === 'string').join(' ')
    : typeof props.children === 'string' ? props.children : '';
  return [
    props['aria-label'],
    props.title,
    props.label,
    props.name,
    props.role,
    props['data-media-kind'],
    props['data-stream-kind'],
    props['data-source'],
    props['data-testid'],
    props.remoteProducerId,
    props.producerId,
    componentName,
    childText,
  ].filter(Boolean).join(' ');
}

/** Screens and whiteboards belong to the classroom canvas, not its camera. */
export function isClassroomNonCameraProjection(element) {
  return NON_CAMERA_PATTERN.test(elementText(element));
}

export function classroomProjectionKind(element) {
  const text = elementText(element);
  if (WHITEBOARD_PATTERN.test(text)) return 'whiteboard';
  if (SCREEN_PATTERN.test(text)) return 'screen';
  return 'camera';
}

function liveClassroomParameters(parameters = {}) {
  try { return getCurrentParams({ parameters }) || parameters || {}; } catch (_) { return parameters || {}; }
}

function breakoutRoomMembers(room) {
  return (Array.isArray(room) ? room : room?.participants || room?.members || room?.users || [])
    .map((entry) => String(entry?.name || entry?.member || entry || '').trim())
    .filter(Boolean);
}

/** The current learner's real breakout and its roster, read from the room. */
export function classroomBreakoutMediaView(parameters = {}) {
  const source = liveClassroomParameters(parameters);
  let breakout = {};
  try { breakout = getBreakoutState({ parameters: source }) || {}; } catch (_) { breakout = {}; }
  const rooms = Array.isArray(breakout.rooms)
    ? breakout.rooms
    : Array.isArray(source.breakoutRooms) ? source.breakoutRooms : [];
  const member = String(source.member || '').trim();
  const instructorNames = new Set(participantEntries(source)
    .filter(isInstructor)
    .map((participant) => normalized(participantName(participant)))
    .filter(Boolean));
  const learnerRoomMembers = (room) => breakoutRoomMembers(room)
    .filter((name) => !instructorNames.has(normalized(name)));
  const rosterRoom = rooms.findIndex((room) => breakoutRoomMembers(room).includes(member));
  const hostRoom = Number.isInteger(breakout.currentRoom) ? breakout.currentRoom : -1;
  const learnerRoomValue = Number(source.memberRoom ?? source.breakOutRoom);
  const learnerRoom = Number.isInteger(learnerRoomValue) ? learnerRoomValue : -1;
  const localIsHost = String(firstValue(source.islevel, source.isLevel, source.level)) === '2';
  // `getBreakoutState().currentRoom` is MediaSFU's `hostNewRoom`. It describes
  // the room the teacher is visiting, not the room assigned to every learner.
  // Preferring it made the whole class announce Group 1 whenever the host
  // visited Group 1, even though the server plan was still split correctly.
  // A learner's own assignment (and then their exact roster membership) is
  // authoritative; only the host view may follow `hostNewRoom`.
  const roomIndex = localIsHost
    ? hostRoom
    : learnerRoom >= 0 ? learnerRoom : rosterRoom;
  const active = breakout.active === true
    || Boolean(source.breakOutRoomStarted && !source.breakOutRoomEnded);
  const assignedNames = new Set(rooms.flatMap(learnerRoomMembers));
  const mainLobbyNames = participantEntries(source)
    .filter((participant) => !isInstructor(participant))
    .map(participantName)
    .filter((name) => name && !assignedNames.has(name));
  const mainRoomsLength = Math.max(0, Number(source.mainRoomsLength) || 0);
  const pageIndex = active && roomIndex >= 0 ? mainRoomsLength + roomIndex : 0;
  const assignedMemberNames = active
    ? roomIndex >= 0
      // MediaSFU may publish a learner's room list as peers-only while
      // `currentRoom` already carries that learner's authoritative assignment.
      // The local learner still occupies a seat in that room. Include them
      // exactly once so the displayed count and peer sentence cannot disagree.
      ? [...new Set([member, ...learnerRoomMembers(rooms[roomIndex])].filter(Boolean))]
      : [...new Set([
        ...mainLobbyNames,
        ...(mainLobbyNames.includes(member) ? [] : [member]),
      ].filter(Boolean))]
    : [];
  return Object.freeze({
    active,
    roomIndex: active ? roomIndex : -1,
    rooms,
    memberNames: assignedMemberNames,
    pageIndex,
    pageStreams: Object.freeze(Array.isArray(source.paginatedStreams?.[pageIndex])
      ? source.paginatedStreams[pageIndex] : []),
    source,
  });
}

/**
 * Validate the MediaSFU-owned page for a learner's assigned breakout.
 *
 * MediaSFU selects and resumes the page when the server publishes the
 * participant's breakout assignment. This compatibility helper must not
 * manufacture a page or resume a consumer before that publication.
 */
export async function activateClassroomBreakoutPage(parameters = {}, roomIndex = -1) {
  const source = liveClassroomParameters(parameters);
  const target = Number(roomIndex);
  if (!Number.isInteger(target) || target < -1) return false;
  const view = classroomBreakoutMediaView(source);
  if (!view.active) return false;
  return target < 0 || view.roomIndex === target;
}

function whiteboardUserName(user) {
  if (typeof user === 'string') return normalized(user);
  return normalized(firstValue(user?.name, user?.member, user?.displayName, user?.username, user?.userName));
}

/** The room chooses who may edit. Everyone else still receives the board. */
export function classroomWhiteboardAccess(parameters = {}) {
  const source = liveClassroomParameters(parameters);
  const active = Boolean(source.whiteboardStarted && !source.whiteboardEnded);
  if (!active) return Object.freeze({ active: false, canEdit: false, role: 'inactive', source });
  const member = normalized(source.member);
  const selected = (Array.isArray(source.whiteboardUsers) ? source.whiteboardUsers : [])
    .some((user) => whiteboardUserName(user) === member);
  const isHost = String(firstValue(source.islevel, source.isLevel, source.level)) === '2';
  return Object.freeze({ active: true, canEdit: isHost || selected, role: isHost || selected ? 'editor' : 'viewer', source });
}

export function classroomWhiteboardStatus(parameters = {}) {
  const presentation = resolveClassroomPresentation(parameters);
  if (presentation.kind !== 'whiteboard') return 'away';
  const canvas = presentation.source?.canvasWhiteboard?.current || presentation.source?.canvasWhiteboard;
  return canvas || presentation.elements.length ? 'live' : 'opening';
}

/**
 * Keep a headless/hybrid learner aware of the whiteboard lifecycle.
 *
 * MediaSFU's `Whiteboard` component owns the `whiteboardUpdated` listener in
 * the returned UI. A headless page cannot wait to mount that component until
 * `whiteboardStarted` becomes true: without a listener, that flag can never
 * become true for a learner. This mirrors the SDK event state transition so
 * the learner can mount the real board after the first room event arrives.
 */
export async function applyClassroomWhiteboardUpdate(parameters = {}, data = {}) {
  const live = liveClassroomParameters(parameters);
  const users = Array.isArray(data.whiteboardUsers) ? data.whiteboardUsers : [];
  live.updateWhiteboardUsers?.(users);

  const board = data.whiteboardData && typeof data.whiteboardData === 'object'
    ? data.whiteboardData
    : {};
  if (Array.isArray(board.shapes)) live.updateShapes?.(board.shapes);
  if (Array.isArray(board.redoStack)) live.updateRedoStack?.(board.redoStack);
  if (Array.isArray(board.undoStack)) live.updateUndoStack?.(board.undoStack);
  if (board.useImageBackground != null) live.updateUseImageBackground?.(Boolean(board.useImageBackground));

  const started = data.status === 'started';
  const ended = data.status === 'ended';
  if (!started && !ended) return { active: Boolean(live.whiteboardStarted && !live.whiteboardEnded) };

  live.updateWhiteboardStarted?.(started);
  live.updateWhiteboardEnded?.(ended);
  if (String(firstValue(live.islevel, live.isLevel, live.level)) !== '2') {
    live.updateShareScreenStarted?.(started);
    live.updateScreenId?.(started ? `whiteboard-${live.roomName || ''}` : '');
    await live.onScreenChanges?.({ changed: true, parameters: live });
  }
  return { active: started, users };
}

function classroomScreenProducerId(parameters = {}) {
  const direct = firstValue(parameters.screenId, parameters.screenProducerId);
  if (typeof direct === 'string' && direct && !direct.startsWith('whiteboard-')) return direct;
  const member = normalized(parameters.member);
  const sharer = participantEntries(parameters).find((participant) => (
    participant?.ScreenOn === true
      && normalized(participantName(participant)) !== member
      && typeof participant?.ScreenID === 'string'
      && participant.ScreenID
      && !participant.ScreenID.startsWith('whiteboard-')
  ));
  return sharer?.ScreenID || '';
}

function screenShareState(
  parameters = {},
  readShare = getScreenShareStream,
  readConsumer = consumerStreamForProducer,
) {
  try {
    const share = readShare({ parameters }) || {};
    const producerId = classroomScreenProducerId(parameters);
    const consumerStream = !share.stream && producerId
      ? readConsumer(parameters, producerId, 'video')
      : null;
    return {
      stream: share.stream && typeof share.stream.getVideoTracks === 'function'
        ? share.stream
        : consumerStream,
      isLocal: Boolean(share.isLocal),
      active: Boolean(share.active || share.stream || consumerStream
        || parameters.screenAlreadyOn || parameters.shareScreenStarted),
    };
  } catch (_) {
    return {
      stream: null,
      isLocal: false,
      active: Boolean(parameters.screenAlreadyOn || parameters.shareScreenStarted),
    };
  }
}

/**
 * The room owns presentation truth. Whiteboard/session flags and the SDK's
 * prepared main/other grids are read together so teacher and learner cannot
 * choose different stages from stale local UI state.
 */
export function resolveClassroomPresentation(
  parameters = {},
  readShare = getScreenShareStream,
  readConsumer = consumerStreamForProducer,
  stateOverride = {},
) {
  const source = liveClassroomParameters(parameters);
  const prepared = uniqueElements([
    ...validElements(source.mainGridStream),
    ...(Array.isArray(source.otherGridStreams) ? source.otherGridStreams.flatMap(validElements) : []),
  ], 'video');
  const boards = prepared.filter((element) => classroomProjectionKind(element) === 'whiteboard');
  const screens = prepared.filter((element) => classroomProjectionKind(element) === 'screen');
  const hasBoardOverride = typeof stateOverride.whiteboardActive === 'boolean';
  const boardActive = hasBoardOverride
    ? stateOverride.whiteboardActive
    : Boolean(source.whiteboardStarted && !source.whiteboardEnded);
  const boardExplicitlyEnded = hasBoardOverride
    ? !stateOverride.whiteboardActive
    : source.whiteboardEnded === true;
  const share = screenShareState(source, readShare, readConsumer);

  if (boardActive || (boards.length && !boardExplicitlyEnded)) {
    return Object.freeze({
      active: true,
      kind: 'whiteboard',
      label: 'Shared whiteboard',
      elements: Object.freeze(boards.slice(0, 1)),
      stream: null,
      isLocal: false,
      source,
      resolution: boards.length ? 'prepared-whiteboard' : 'whiteboard-starting',
    });
  }
  const preparedScreenWithoutRoomFlag = screens.length
    && source.screenAlreadyOn == null
    && source.shareScreenStarted == null;
  // Ending a whiteboard also tears down the synthetic screen identity used to
  // promote its canvas. The SDK applies that layout cleanup asynchronously;
  // without this guard an accepted `ended` event briefly turns the board into
  // a fake screen-share card before the old flags clear.
  const suppressStaleWhiteboardShare = hasBoardOverride
    && stateOverride.whiteboardActive === false
    && !share.stream
    && !classroomScreenProducerId(source);
  if (!suppressStaleWhiteboardShare
    && (share.active || source.screenAlreadyOn === true || source.shareScreenStarted === true || preparedScreenWithoutRoomFlag)) {
    return Object.freeze({
      active: true,
      kind: 'screen',
      label: share.isLocal ? 'Your shared screen' : 'Shared screen',
      elements: Object.freeze(screens.slice(0, 1)),
      stream: share.stream,
      isLocal: share.isLocal,
      source,
      resolution: screens.length ? 'prepared-screen' : share.stream ? 'screen-stream' : 'screen-starting',
    });
  }
  return Object.freeze({
    active: false,
    kind: 'none',
    label: '',
    elements: Object.freeze([]),
    stream: null,
    isLocal: false,
    source,
    resolution: 'none',
  });
}

/** Visible-state fingerprint used by shells whose SDK bag is ref-backed. */
export function classroomPresentationSignature(parameters = {}) {
  const presentation = resolveClassroomPresentation(parameters);
  const element = presentation.elements[0];
  return [
    presentation.kind,
    presentation.resolution,
    element?.key || elementText(element),
    presentation.stream?.id || '',
  ].join(':');
}

function elementProducerId(element, kind) {
  const props = element?.props || {};
  const participant = props.participant || props.participantData || props.user || props.memberInfo || props.member || {};
  const media = props.media || props.streamInfo || props.source || {};
  const value = kind === 'video'
    ? firstValue(
      props.sourceId,
      props['data-source-id'],
      props.remoteProducerId,
      props.videoProducerId,
      props.producerId,
      props['data-video-producer-id'],
      props['data-producer-id'],
      props.id,
      media.videoID,
      media.videoId,
      media.producerId,
      participant.videoID,
      participant.videoId,
      participant.videoProducerId,
    )
    : firstValue(
      props.sourceId,
      props['data-source-id'],
      props.remoteAudioProducerId,
      props.audioProducerId,
      props.producerId,
      props['data-audio-producer-id'],
      props['data-producer-id'],
      props.id,
      media.audioID,
      media.audioId,
      media.producerId,
      participant.audioID,
      participant.audioId,
      participant.audioProducerId,
    );
  return typeof value === 'object' ? firstValue(value?.id, value?.producerId) : value;
}

function elementParticipantName(element) {
  const props = element?.props || {};
  const participant = props.participant || props.participantData || props.user || props.memberInfo || props.member || {};
  const media = props.media || props.streamInfo || props.source || {};
  return firstValue(
    props.name,
    props.participantName,
    props.memberName,
    props['data-member'],
    props.member,
    props.label,
    media.name,
    media.participantName,
    participantName(participant),
  );
}

function uniqueElements(elements, kind) {
  const seen = new Set();
  return elements.filter((element, index) => {
    const key = elementProducerId(element, kind) || elementParticipantName(element) || element.key || index;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function preparedElements(parameters = {}, kind) {
  const main = validElements(parameters.mainGridStream);
  const pages = Array.isArray(parameters.otherGridStreams) ? parameters.otherGridStreams : [];
  // The SDK can move the instructor between FlexibleVideo's main projection
  // and any OtherGrid page (especially in webinar mode). Never assume the
  // current page is the page containing the teaching camera.
  const allPages = pages.flatMap(validElements);
  return uniqueElements([...main, ...allPages].filter((element) => !isClassroomNonCameraProjection(element)), kind);
}

function selectForParticipant(elements, participant, kind) {
  if (!elements.length) return { elements: [], resolution: 'none' };
  const producerId = participantProducerId(participant, kind);
  if (validProducerId(producerId)) {
    const exact = elements.filter((element) => elementProducerId(element, kind) === producerId);
    return exact.length
      ? { elements: exact, resolution: 'participant-producer-id' }
      // A prepared card can briefly omit its producer metadata while the SDK
      // is replacing the element in place. A singleton camera is deterministic
      // and safe to use during that short transition; never guess when there
      // are multiple camera candidates.
      : elements.length === 1
        ? { elements, resolution: 'single-camera-fallback' }
        : { elements: [], resolution: 'participant-producer-unresolved' };
  }
  const name = participantName(participant);
  if (name) {
    const exact = elements.filter((element) => normalized(elementParticipantName(element)) === normalized(name));
    if (exact.length) return { elements: exact, resolution: 'participant-name' };
  }
  return elements.length === 1
    ? { elements, resolution: 'single-camera-fallback' }
    : { elements: [], resolution: 'ambiguous-participant' };
}

/**
 * Match only the selected instructor/learner's prepared SDK cards. A producer
 * id is authoritative; unique name and singleton fallbacks are deliberately
 * bounded. The result never promotes a screen-share or whiteboard card.
 */
/**
 * Is this person actually publishing video?
 *
 * The SDK prepares a card as soon as somebody is in the room, so trusting the
 * card alone paints a black rectangle under a 'Camera live' label. Your own
 * tile trusts the room flag (a roster videoID can linger after switch-off);
 * everyone else is judged by a usable producer id.
 */
function targetCameraOn(parameters, participant) {
  // Unresolved counts as "you": before the SDK publishes the participant list
  // there is no producer id to judge by, and the local flag is the only signal
  // available. Judging a *remote* person by your own flag would be wrong, so
  // that case still requires their producer id.
  const isSelfOrUnknown = !participant
    || (participant?.name && participant.name === parameters?.member);
  if (isSelfOrUnknown) return Boolean(parameters?.videoAlreadyOn);
  return validProducerId(participantProducerId(participant, 'video'));
}

export function selectClassroomMedia(parameters = {}, role = 'instructor') {
  const target = role === 'learner'
    ? resolveClassroomLearner(parameters)
    : resolveClassroomInstructor(parameters);
  const allVideoElements = uniqueElements([
    ...validElements(parameters.mainGridStream),
    ...(Array.isArray(parameters.otherGridStreams) ? parameters.otherGridStreams.flatMap(validElements) : []),
  ], 'video');
  const videos = allVideoElements.filter((element) => !isClassroomNonCameraProjection(element));
  const audio = [
    ...(Array.isArray(parameters.audioOnlyStreams) ? parameters.audioOnlyStreams : []),
    ...(Array.isArray(parameters.audioGridStreams) ? parameters.audioGridStreams : []),
    ...(Array.isArray(parameters.audioGridStream) ? parameters.audioGridStream : []),
  ].filter(React.isValidElement).filter((element) => !isClassroomNonCameraProjection(element));
  const cameraOn = targetCameraOn(parameters, target.participant);
  const videoSelection = selectForParticipant(videos, target.participant, 'video');
  const audioSelection = selectForParticipant(uniqueElements(audio, 'audio'), target.participant, 'audio');
  return Object.freeze({
    role,
    target: target.participant,
    targetResolution: target.resolution,
    // Whether this person's camera is on, which is a different question from
    // whether the SDK has prepared a card for it. Measured on a real class: the
    // teacher's camera was on and the only prepared card was a `CapsuleMiniCard`
    // — an identity placeholder with no media on it — so a projection that
    // decided by counting prepared cards showed "Camera off" over a running
    // camera. The grid below resolves the actual picture.
    cameraOn,
    video: Object.freeze(cameraOn ? videoSelection.elements.slice(0, 2) : []),
    // Never capped: an unmounted audio card is a person nobody can hear.
    audio: Object.freeze(audioSelection.elements),
    videoResolution: videoSelection.resolution,
    audioResolution: audioSelection.resolution,
    excludedVideoCount: Math.max(0, allVideoElements.length - videos.length),
  });
}

export function hasClassroomMedia(parameters = {}, role = 'instructor') {
  const media = selectClassroomMedia(parameters, role);
  return Boolean(media.video.length || media.audio.length);
}

function ClassroomScreenStream({ stream, label }) {
  const videoRef = useRef(null);
  useEffect(() => {
    const node = videoRef.current;
    if (!node) return undefined;
    node.srcObject = stream || null;
    if (stream) {
      try { node.play?.().catch?.(() => {}); } catch (_) { /* autoplay owns the result */ }
    }
    return () => { if (node.srcObject === stream) node.srcObject = null; };
  }, [stream]);
  return <video ref={videoRef} autoPlay playsInline muted aria-label={label} data-testid="classroom-screen-share-video" />;
}

function safePromotedWhiteboardParameters(parameters) {
  const source = liveClassroomParameters(parameters);
  const safe = { ...source };
  ['participants', 'participantsAll', 'whiteboardUsers', 'shapes', 'redoStack', 'undoStack'].forEach((key) => {
    if (!Array.isArray(safe[key])) safe[key] = [];
  });
  if (safe.member == null) safe.member = '';
  if (safe.roomName == null) safe.roomName = '';
  if (safe.islevel == null) safe.islevel = '1';
  if (safe.itemPageLimit == null) safe.itemPageLimit = 2;
  if (safe.meetingDisplayType == null) safe.meetingDisplayType = 'media';
  if (safe.prevMeetingDisplayType == null) safe.prevMeetingDisplayType = 'media';
  if (typeof safe.showAlert !== 'function') safe.showAlert = () => {};
  if (typeof safe.getUpdatedAllParams !== 'function') {
    safe.getUpdatedAllParams = () => safePromotedWhiteboardParameters(parameters);
  }
  return safe;
}

function ClassroomPromotedWhiteboard({ parameters = {} }) {
  const frameRef = useRef(null);
  const [frame, setFrame] = useState({ width: 960, height: 540 });
  const [, refreshToolbar] = useState(0);
  const access = classroomWhiteboardAccess(parameters);
  const safe = useMemo(() => safePromotedWhiteboardParameters(parameters), [parameters]);
  const highResolution = ['fhd', 'qhd'].includes(String(firstValue(safe.targetResolution, safe.targetResolutionHost)).toLowerCase());
  const nativeWidth = highResolution ? 1920 : 1280;
  const nativeHeight = highResolution ? 1080 : 720;
  const scale = Math.min(frame.width / nativeWidth, frame.height / nativeHeight);
  useEffect(() => {
    const node = frameRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const next = {
        width: Math.max(280, Math.round(entry.contentRect.width)),
        height: Math.max(158, Math.round(entry.contentRect.height)),
      };
      setFrame((current) => (
        Math.abs(current.width - next.width) < 8 && Math.abs(current.height - next.height) < 8
          ? current
          : next
      ));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const handleToolbarInteraction = useCallback((event) => {
    const target = event.target;
    if (typeof target?.closest !== 'function') return;
    if (!target.closest('#toolbar .dropdown-toggle, #toolbar .dropdown-item')) return;
    // mediasfu-reactjs currently stores the whiteboard's open dropdown in a
    // ref. Its click handler updates that ref, but does not schedule the render
    // that reveals (or closes) the menu. Let the SDK handler run first, then
    // refresh this narrow boundary so its own menu and tool callbacks work.
    refreshToolbar((revision) => revision + 1);
  }, []);
  return (
    <div
      ref={frameRef}
      onClick={handleToolbarInteraction}
      className="classroom-presentation__whiteboard"
      data-testid="classroom-promoted-whiteboard"
      data-whiteboard-access={access.role}
      aria-label={access.canEdit ? 'Interactive shared whiteboard' : 'Shared whiteboard, view only'}
    >
      <div
        className="classroom-presentation__whiteboard-scale"
        style={{
          width: nativeWidth,
          height: nativeHeight,
          transform: `translate(-50%, -50%) scale(${scale})`,
        }}
      >
        <Whiteboard
          customWidth={nativeWidth}
          customHeight={nativeHeight}
          parameters={safe}
          showAspect
          isDarkModeValue
        />
      </div>
    </div>
  );
}

export function ClassroomPresentationSurface({
  parameters = {},
  presentation: suppliedPresentation = null,
  ready = false,
  className = '',
}) {
  const presentation = suppliedPresentation || resolveClassroomPresentation(parameters);
  const Icon = presentation.kind === 'whiteboard' ? PanelsTopLeft : MonitorUp;
  const prepared = presentation.elements[0] || null;
  const boardAccess = presentation.kind === 'whiteboard'
    ? classroomWhiteboardAccess(presentation.source || parameters)
    : null;
  const boardStatus = presentation.kind === 'whiteboard'
    ? classroomWhiteboardStatus(presentation.source || parameters)
    : '';
  return (
    <section
      className={`classroom-presentation${presentation.active ? ' is-active' : ' is-idle'} is-${presentation.kind} ${className}`.trim()}
      aria-label={presentation.label || 'Class presentation'}
      data-testid="classroom-presentation"
      data-presentation-kind={presentation.kind}
      data-presentation-resolution={presentation.resolution}
      data-whiteboard-status={boardStatus || undefined}
      data-whiteboard-access={boardAccess?.role || undefined}
    >
      <header>
        <span><Icon size={14} aria-hidden="true" /> {presentation.label || 'Class presentation'}</span>
        <strong>
          {presentation.kind === 'whiteboard' && presentation.active
            ? `${boardStatus.toUpperCase()} · ${boardAccess.canEdit ? 'YOU CAN DRAW' : 'VIEW ONLY'}`
            : presentation.active ? 'LIVE FOR THE CLASS' : 'NOT SHARING'}
        </strong>
      </header>
      <div className="classroom-presentation__canvas">
        {!ready || !presentation.active ? (
          <div className="classroom-presentation__pending" role="status">
            <Icon size={22} aria-hidden="true" />
            <strong>{ready ? 'Nothing is being presented.' : 'The class presentation will appear when the room is ready.'}</strong>
          </div>
        ) : presentation.kind === 'whiteboard' ? (
          <ClassroomPromotedWhiteboard parameters={presentation.source || parameters} />
        ) : prepared ? (
          <div className="classroom-presentation__prepared" data-testid="classroom-prepared-presentation">{prepared}</div>
        ) : presentation.kind === 'screen' && presentation.stream ? (
          <ClassroomScreenStream stream={presentation.stream} label={presentation.label} />
        ) : (
          <div className="classroom-presentation__pending" role="status">
            <Icon size={22} aria-hidden="true" />
            <strong>{presentation.kind === 'whiteboard' ? 'The shared board is opening…' : 'The shared screen is starting…'}</strong>
            <small>Keep this view open; the room is preparing the shared surface.</small>
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Hybrid learner stage: shared work takes the main canvas and cameras move to
 * the companion strip. With no presentation, the teacher remains the main
 * picture and the learner keeps a compact self-view. Classroom rooms use
 * MediaSFU's webinar contract, so the teacher also remains a global camera and
 * audio source while learner media is scoped to a breakout room.
 */
export function ClassroomHybridParticipantMedia({ parameters = {}, ready = false }) {
  useClassroomBreakoutPage(parameters, ready);
  const [, refresh] = useState(0);
  const parametersRef = useRef(parameters);
  parametersRef.current = parameters;
  const [whiteboardActiveOverride, setWhiteboardActiveOverride] = useState(null);
  const presentationSignatureRef = useRef('');
  useEffect(() => {
    if (!ready) return undefined;
    const refreshIfChanged = () => {
      const next = resolveClassroomPresentation(
        parameters,
        undefined,
        undefined,
        typeof whiteboardActiveOverride === 'boolean' ? { whiteboardActive: whiteboardActiveOverride } : {},
      );
      const signature = [
        next.kind,
        next.resolution,
        next.elements[0]?.key || elementText(next.elements[0]),
        next.stream?.id || '',
      ].join(':');
      if (signature === presentationSignatureRef.current) return;
      presentationSignatureRef.current = signature;
      refresh((value) => value + 1);
    };
    refreshIfChanged();
    const timer = window.setInterval(refreshIfChanged, 750);
    return () => window.clearInterval(timer);
  }, [ready, parameters, whiteboardActiveOverride]);
  useEffect(() => { setWhiteboardActiveOverride(null); }, [parameters?.roomName]);
  useEffect(() => {
    if (!ready) return undefined;
    const live = liveClassroomParameters(parameters);
    const socket = live.socket;
    if (!socket || typeof socket.on !== 'function') return undefined;
    const onWhiteboardUpdated = (data) => {
      if (data?.status === 'started') setWhiteboardActiveOverride(true);
      if (data?.status === 'ended') setWhiteboardActiveOverride(false);
      void applyClassroomWhiteboardUpdate(parameters, data)
        .finally(() => refresh((value) => value + 1));
    };
    socket.on('whiteboardUpdated', onWhiteboardUpdated);
    return () => { socket.off?.('whiteboardUpdated', onWhiteboardUpdated); };
  }, [parameters, ready]);
  const presentation = resolveClassroomPresentation(
    parameters,
    undefined,
    undefined,
    typeof whiteboardActiveOverride === 'boolean' ? { whiteboardActive: whiteboardActiveOverride } : {},
  );
  const live = presentation.source;
  const rawBreakoutView = classroomBreakoutMediaView(live);
  const stableBreakoutRef = useRef({ roomIndex: -1, rooms: [], memberNames: [] });
  if (rawBreakoutView.active && rawBreakoutView.roomIndex >= 0 && rawBreakoutView.memberNames.length) {
    stableBreakoutRef.current = rawBreakoutView;
  } else if (rawBreakoutView.active && rawBreakoutView.rooms.length) {
    // A populated room plan that does not contain this learner is an
    // authoritative main-lobby assignment, not a transient missing update.
    stableBreakoutRef.current = rawBreakoutView;
  } else if (!rawBreakoutView.active) {
    stableBreakoutRef.current = { roomIndex: -1, rooms: [], memberNames: [] };
  }
  const breakoutView = rawBreakoutView.active && !rawBreakoutView.rooms.length
    && stableBreakoutRef.current.roomIndex >= 0
    ? { ...rawBreakoutView, ...stableBreakoutRef.current, active: true }
    : rawBreakoutView;
  const breakoutNamesKey = breakoutView.memberNames.join('|');
  const matchBreakoutPeer = useCallback((state) => (
    !state.isSelf && !state.isHost && !isInstructor(state.participant)
      && breakoutNamesKey.split('|').includes(state.name)
  ), [breakoutNamesKey]);
  const matchSelf = useCallback((state) => state.isSelf, []);
  const peerNames = breakoutView.memberNames.filter((name) => name !== live.member);
  let classroomMediaStates = [];
  try { classroomMediaStates = listParticipantMediaStates({ parameters: live }) || []; } catch (_) { classroomMediaStates = []; }
  const instructorName = normalized(participantName(resolveClassroomInstructor(live).participant));
  const classmateNames = [...new Set(classroomMediaStates
    .filter((state) => !state?.isSelf && !state?.isHost && !isInstructor(state?.participant))
    .map((state) => String(state?.name || participantName(state?.participant)).trim())
    .filter((name) => name
      && normalized(name) !== normalized(live.member)
      && normalized(name) !== instructorName))]
    // MediaSFU may publish roster snapshots in transport-arrival order. Keep
    // the learner strip in a deterministic name order so a publication cannot
    // make two otherwise stable cards trade places on every refresh.
    .sort((left, right) => left.localeCompare(right));
  const classmateNamesKey = classmateNames.join('|');
  const matchClassmate = useCallback((state) => (
    !state.isSelf && classmateNamesKey.split('|').includes(state.name)
  ), [classmateNamesKey]);
  return (
    <div
      className={`classroom-hybrid-participant-media${presentation.active ? ' is-presenting' : ''}${breakoutView.active ? ' is-breakout' : ''}`}
      data-testid="classroom-hybrid-participant-media"
      data-presentation-kind={presentation.kind}
      data-breakout-active={breakoutView.active ? 'true' : 'false'}
      data-breakout-room={breakoutView.roomIndex}
    >
      <main>
        {breakoutView.active ? (
          <section className="classroom-breakout-media" aria-label={breakoutView.roomIndex >= 0 ? `Breakout group ${breakoutView.roomIndex + 1}` : 'Main lobby'}>
            <header>
              <div>
                <span>{breakoutView.roomIndex >= 0 ? 'YOUR BREAKOUT' : 'CLASS LOBBY'}</span>
                <strong>{breakoutView.roomIndex >= 0 ? `Group ${breakoutView.roomIndex + 1}` : 'Main lobby'}</strong>
              </div>
              <b>{breakoutView.memberNames.length} {breakoutView.memberNames.length === 1 ? 'person' : 'people'}</b>
            </header>
            <p>{peerNames.length
              ? breakoutView.roomIndex >= 0
                ? `You are working with ${peerNames.join(', ')}.`
                : `You are in the main lobby with ${peerNames.join(', ')}.`
              : breakoutView.roomIndex >= 0
                ? 'You are currently the only learner in this group.'
                : 'You are currently the only person in the main lobby.'}</p>
            <CapsuleMediaGrid
              parameters={live}
              ready={ready}
              label={breakoutView.roomIndex >= 0 ? `Group ${breakoutView.roomIndex + 1} live media` : 'Main lobby live media'}
              className="classroom-breakout-media__grid"
              match={matchBreakoutPeer}
              participantOrder={peerNames}
              placeholderParticipants={peerNames}
              streamPageIndex={breakoutView.pageIndex}
              maxParticipants={5}
              maxColumns={2}
              strictParticipantMedia
              emptyLabel={breakoutView.roomIndex >= 0
                ? 'Your group peers appear here as their room media arrives.'
                : 'Other people in the main lobby appear here as their media arrives.'}
            />
          </section>
        ) : presentation.active
          ? <ClassroomPresentationSurface presentation={presentation} ready={ready} />
          : <ClassroomMediaProjection parameters={live} ready={ready} role="instructor" label="Instructor live media" className="solution-capsule-participant__classroom-media" />}
      </main>
      <aside aria-label={breakoutView.active ? 'Your camera in the breakout' : presentation.active ? 'Class camera strip' : 'Your camera preview'}>
        {presentation.active || breakoutView.active ? (
          <ClassroomMediaProjection parameters={live} ready={ready} role="instructor" label="Instructor camera" className="classroom-hybrid-participant-media__teacher" />
        ) : null}
        {!breakoutView.active ? (
          <section className="classroom-classmate-strip" aria-label="Other learners">
            <header>
              <span>CLASSMATES</span>
              <b>{classmateNames.filter((name) => !isSigningAvatar(name)).length}</b>
            </header>
            <CapsuleMediaGrid
              parameters={live}
              ready={ready}
              label="Other learners live media"
              className="classroom-classmate-strip__grid"
              match={matchClassmate}
              participantOrder={classmateNames}
              placeholderParticipants={classmateNames}
              streamPageIndex={0}
              maxParticipants={5}
              maxColumns={2}
              strictParticipantMedia
              emptyLabel="Other learners appear here when they join the class."
            />
          </section>
        ) : null}
        <CapsuleMediaGrid
          parameters={live}
          ready={ready}
          label="You"
          className="solution-capsule-participant__self-media"
          match={matchSelf}
          maxParticipants={1}
          emptyLabel="Your camera preview appears here when you turn media on."
        />
      </aside>
    </div>
  );
}

export default function ClassroomMediaProjection({
  parameters = {},
  ready = false,
  role = 'instructor',
  label = role === 'learner' ? 'Learner live media' : 'Instructor live media',
  className = '',
}) {
  const media = selectClassroomMedia(parameters, role);
  const promotedScreenProducerId = classroomScreenProducerId(parameters);
  const targetName = participantName(media.target) || (role === 'learner' ? 'Learner' : 'Instructor');
  // Keyed on the resolved name rather than the participant object: the bag is
  // republished constantly and a fresh object each render would re-arm
  // CapsuleMediaGrid's polling effect on every publication.
  const targetIdentity = participantName(media.target);
  const matchTarget = useCallback(
    (state) => Boolean(targetIdentity) && state.name === targetIdentity,
    [targetIdentity]
  );
  if (!ready) {
    return (
      <div className={`classroom-media-projection classroom-media-projection--pending ${className}`.trim()} role="status">
        <Video size={16} aria-hidden="true" />
        <span>{`${label} will appear when the room is ready.`}</span>
      </div>
    );
  }
  if (!media.cameraOn && !media.video.length && !media.audio.length) {
    // Keep the participant resolver mounted even while the roster still says
    // "no media". A returned-UI learner can already own the teacher's decoded
    // consumer while the participant record has neither videoID nor hasVideo;
    // replacing the resolver with a static avatar at that point makes the
    // publication lag permanent. CapsuleMediaGrid still renders the same
    // identity card when there truly is no delivered camera.
    return (
      <div
        className={`classroom-media-projection has-video is-resolving ${className}`.trim()}
        aria-label={label}
        data-testid={`classroom-${role}-media`}
        data-media-presentation="resolving"
      >
        <CapsuleMediaGrid
          parameters={parameters}
          ready={ready}
          label={label}
          match={matchTarget}
          maxParticipants={1}
          strictParticipantMedia
          excludeProducerIds={promotedScreenProducerId ? [promotedScreenProducerId] : []}
          emptyLabel={`${targetName} is not sending media.`}
          className="classroom-media-projection__grid"
        />
        <div className="classroom-media-projection__status" aria-label={`${label} status`}>
          <span><Mic size={12} aria-hidden="true" /> Media state follows room</span>
          <span><VideoOff size={12} aria-hidden="true" /> Waiting for camera</span>
        </div>
      </div>
    );
  }
  // The roster decides whether a camera is on; the grid decides what picture
  // there is to show for it. Deciding here by counting prepared cards was what
  // made the status line and the card a few pixels below it disagree.
  const hasVideo = media.cameraOn || media.video.length > 0;
  return (
    <div
      className={`classroom-media-projection${hasVideo ? ' has-video' : ' is-audio-only'} ${className}`.trim()}
      aria-label={label}
      data-testid={`classroom-${role}-media`}
      data-media-source="mediasfu-sdk-prepared"
      data-media-role={role}
      data-media-presentation={hasVideo ? 'video' : 'audio-only'}
      data-target-resolution={media.targetResolution}
      data-video-resolution={media.videoResolution}
      data-audio-resolution={media.audioResolution}
      data-excluded-non-camera-count={media.excludedVideoCount}
    >
      {hasVideo ? (
        // Our own grid, not `ModernFlexibleVideo`. The SDK grid sizes itself to
        // its content with inline `max-width`/`max-height` — here it was pinned
        // to 720×405 regardless of the frame it landed in — and it renders the
        // SDK's own chrome, which this surface is supposed to replace. The grid
        // is narrowed to the one participant this projection is *for*, so the
        // instructor panel cannot start showing a learner.
        <CapsuleMediaGrid
          parameters={parameters}
          ready={ready}
          label={label}
          match={matchTarget}
          maxParticipants={1}
          strictParticipantMedia
          excludeProducerIds={promotedScreenProducerId ? [promotedScreenProducerId] : []}
          emptyLabel={`${targetName} is not sending video yet.`}
          className="classroom-media-projection__grid"
        />
      ) : (
        <div className="classroom-media-projection__audio-only" data-testid="classroom-audio-only-card">
          <span><Mic size={17} aria-hidden="true" /></span>
          <div><strong>{targetName}</strong><small>Live microphone · Camera off</small></div>
          <VideoOff size={15} aria-label="Camera off" />
        </div>
      )}
      <div className="classroom-media-projection__status" aria-label={`${label} status`}>
        <span><Mic size={12} aria-hidden="true" /> {media.audio.length ? 'Mic live' : 'Mic state follows room'}</span>
        <span>{hasVideo ? <><Video size={12} aria-hidden="true" /> Camera on</> : <><VideoOff size={12} aria-hidden="true" /> Camera off</>}</span>
      </div>
      {media.audio.length ? <div className="classroom-media-projection__audio" aria-label={`${label} audio`}><AudioGrid componentsToRender={media.audio} /></div> : null}
    </div>
  );
}
