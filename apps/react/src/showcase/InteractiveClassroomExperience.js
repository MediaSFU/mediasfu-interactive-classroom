import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CameraOff, Check, Copy, ExternalLink, Loader2, Mic, MicOff, MonitorUp, ScreenShareOff } from 'lucide-react';
import CaseStudyWorkbench from './CaseStudyWorkbench';
import {
  INTERACTIVE_CLASSROOM_SCENARIO,
  validateCaseStudyScenario,
} from './caseStudyWorkbenchCatalog';
import { getMediaReadiness, getUsableChatSocket } from './capsuleMediaReadiness';
import { createRecipeRunId } from './recipeExecution';
import {
  CUSTOM_CAPSULE_SDK_PLACEHOLDER,
  createSolutionCapsuleRoomController,
  finalizeSolutionCapsuleRoomAfterSdkExit,
} from './solutionCapsuleRoomClient';
import { solutionRecipeJoinOptions } from './solutionCapsuleRecipe';
import { buildSolutionCapsuleParticipantLink } from './solutionCapsuleShareLink';
import ClassroomMediaProjection, {
  ClassroomPresentationSurface,
  classroomPresentationSignature,
  classroomWhiteboardStatus,
  hasClassroomMedia,
  resolveClassroomPresentation,
} from './ClassroomMediaProjection';
import { CapsuleMediaGrid } from './CapsuleMediaGrid';
import ClassroomIntegrationSwitch, { findClassroomMode } from './ClassroomIntegrationSwitch';
import ClassroomHeadlessStudio from './ClassroomHeadlessStudio';
import ClassroomBridgePanels from './ClassroomBridgePanels';
import { useClassroomBreakoutPage } from './classroomBreakoutPage';
import { classroomLiveFeatureSignature, isSigningAvatar, readClassroomFeatures, visitClassroomBreakout } from './classroomLiveFeatures';
import { CLASSROOM_LEARNER_CAPACITY, CLASSROOM_MEDIA_PAGE_LIMIT, CLASSROOM_ROOM_CAPACITY, CLASSROOM_WHITEBOARD_CAPACITY } from './classroomCapacity';
import {
  capsuleMediaPageKey,
  ensureCapsulePageLimit,
} from './capsuleStreamPagination';
import { findCapsuleInviteNameConflict } from './capsuleGuestNames';
import { CLASSROOM_INVITE_TIMEOUT_MS, classroomInviteFailure, readClassroomInviteReadiness } from './classroomInviteState';
import './InteractiveClassroomExperience.css';

const CapsuleHeadlessRoom = lazy(() => import('./CapsuleHeadlessRoom'));
// Angle 2 mounts the SDK's whole UI, so it only loads if a reader asks for it.
const ClassroomReturnedUiRoom = lazy(() => import('./ClassroomReturnedUiRoom'));
const DEFAULT_ROOM_CLIENT = Object.freeze({
  createController: createSolutionCapsuleRoomController,
});
const CLASSROOM_ROOM_MESSAGE_PREFIX = 'CLASSROOM-ROOM-V1';
const CLASSROOM_ROOM_MESSAGE_TYPES = Object.freeze([
  'poll-open',
  'poll-close',
  'poll-vote',
  'whiteboard-tool',
  'whiteboard-open',
  'whiteboard-close',
  'breakout-open',
  'breakout-close',
]);
const RUN_ID_PATTERN = /^recipe-[a-z0-9]{1,10}-[a-z0-9]{5}$/i;
const AUTHOR_ID_PATTERN = /^[a-z][a-z0-9_-]{1,63}$/i;

export { CLASSROOM_LEARNER_CAPACITY, CLASSROOM_MEDIA_PAGE_LIMIT, CLASSROOM_ROOM_CAPACITY, CLASSROOM_WHITEBOARD_CAPACITY } from './classroomCapacity';

function isValidClassroomRoomPayload(type, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  if (type === 'poll-vote') return Number.isInteger(payload.optionIndex) && payload.optionIndex >= 0 && payload.optionIndex <= 2
    && Object.keys(payload).length === 1;
  if (type === 'whiteboard-tool') return ['pointer', 'pen', 'note'].includes(payload.tool)
    && Object.keys(payload).length === 1;
  return [
    'poll-open',
    'poll-close',
    'whiteboard-open',
    'whiteboard-close',
    'breakout-open',
    'breakout-close',
  ].includes(type) && Object.keys(payload).length === 0;
}

/** Stable for one browser-hosted run, but never shared by unrelated hosts. */
export function createClassroomRoomAuthorId(runId) {
  return RUN_ID_PATTERN.test(runId || '') ? `classroom-host-${runId}` : '';
}

/** A deliberately narrow, versioned classroom room-chat protocol. */
export function formatClassroomRoomMessage({ runId, authorId, sequence, type, payload } = {}) {
  if (!RUN_ID_PATTERN.test(runId || '') || !AUTHOR_ID_PATTERN.test(authorId || '')
    || !Number.isSafeInteger(sequence) || sequence < 1 || sequence > 1000000
    || !CLASSROOM_ROOM_MESSAGE_TYPES.includes(type) || !isValidClassroomRoomPayload(type, payload)) return '';
  return `${CLASSROOM_ROOM_MESSAGE_PREFIX} ${JSON.stringify({ version: 1, runId, authorId, sequence, type, payload })}`;
}

/** Strictly accepts only the versioned shape emitted above. */
export function parseClassroomRoomMessage(message) {
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text.startsWith(`${CLASSROOM_ROOM_MESSAGE_PREFIX} `)) return null;
  let value;
  try { value = JSON.parse(text.slice(CLASSROOM_ROOM_MESSAGE_PREFIX.length + 1)); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== 6
    || !['version', 'runId', 'authorId', 'sequence', 'type', 'payload'].every((key) => Object.prototype.hasOwnProperty.call(value, key))
    || value.version !== 1 || !RUN_ID_PATTERN.test(value.runId || '') || !AUTHOR_ID_PATTERN.test(value.authorId || '')
    || !Number.isSafeInteger(value.sequence) || value.sequence < 1 || value.sequence > 1000000
    || !CLASSROOM_ROOM_MESSAGE_TYPES.includes(value.type) || !isValidClassroomRoomPayload(value.type, value.payload)) return null;
  return Object.freeze({
    runId: value.runId,
    authorId: value.authorId,
    sequence: value.sequence,
    type: value.type,
    payload: Object.freeze({ ...value.payload }),
  });
}

export function compactClassroomInviteUrl(value) {
  const text = String(value || '');
  if (text.length <= 62) return text;
  return `${text.slice(0, 38)}…${text.slice(-18)}`;
}

function classroomBreakoutMemberName(entry) {
  return String(entry?.name || entry?.member || entry || '').trim();
}

/** Resolves the host rail independently from the full attendance roster.
 * Page zero is the SDK's main lobby, so learners assigned to any breakout must
 * not remain visible there even though they still belong in attendance. */
export function classroomLearnerViewNames(
  learners = [],
  breakoutRooms = [],
  breakoutActive = false,
  roomIndex = -1,
) {
  const learnerNames = learners
    .map((learner) => classroomBreakoutMemberName(learner))
    .filter(Boolean);
  if (!breakoutActive) return learnerNames;
  const roomMembers = (room) => (Array.isArray(room)
    ? room : room?.participants || room?.members || room?.users || []);
  if (roomIndex >= 0) {
    // The breakout plan is the authoritative selected-room roster. MediaSFU's
    // general participant list is republished while consumers change pages and
    // can briefly omit every selected learner; filtering the plan through that
    // transient list made both cards disappear and reappear. Groups never
    // contain the host, so keep their planned seats until the plan changes.
    return [...new Set(roomMembers(breakoutRooms[roomIndex])
      .map(classroomBreakoutMemberName)
      .filter(Boolean))];
  }
  const assignedNames = new Set(breakoutRooms
    .flatMap((room) => roomMembers(room))
    .map(classroomBreakoutMemberName)
    .filter(Boolean));
  return learnerNames.filter((name) => !assignedNames.has(name));
}

/** Creates a bounded guest-first custom host room; opaque grants and end
 * authority remain closed over by the controller. */
export async function createClassroomManagedRoomSession({
  roomClient = DEFAULT_ROOM_CLIENT,
  teacherName = 'Teacher',
} = {}) {
  const controller = roomClient.createController({ pack: 'interactive-classroom', mode: 'guest' });
  let afterExitInFlight = null;
  return Object.freeze({
    credentials: CUSTOM_CAPSULE_SDK_PLACEHOLDER,
    roomAdapter: controller.roomAdapter,
    createInvite: controller.createInvite,
    // Classroom is a host-led surface.  MediaSFU's conference prepopulation
    // intentionally returns before building a host card; webinar puts the
    // instructor camera into the prepared FlexibleVideo/MainGrid projection
    // while keeping learners as ordinary room participants.
    // The room truncates names to ten characters, so "Classroom host" reached
    // every learner as "Classroomh". A teacher can put their own name here.
    joinOptions: Object.freeze({
      ...solutionRecipeJoinOptions({
        role: 'host',
        userName: teacherName,
        eventType: 'webinar',
        capacity: CLASSROOM_ROOM_CAPACITY,
      }),
      // Keep the currently deployed guest authority's creation contract. Once
      // the verified pack-profile backend is promoted it may accept the media
      // page limit directly; the settled client reflow below already keeps all
      // six supported cameras live without making room creation depend on it.
      meetingRoomParams: Object.freeze({
        type: 'webinar',
        supportSIP: false,
        itemPageLimit: CLASSROOM_WHITEBOARD_CAPACITY,
      }),
    }),
    afterExit: () => {
      if (afterExitInFlight) return afterExitInFlight;
      const cleanup = Promise.resolve().then(() => finalizeSolutionCapsuleRoomAfterSdkExit(controller));
      afterExitInFlight = cleanup;
      cleanup.then(() => {}, () => { if (afterExitInFlight === cleanup) afterExitInFlight = null; });
      return cleanup;
    },
  });
}

export default function InteractiveClassroomExperience({
  scenario = INTERACTIVE_CLASSROOM_SCENARIO,
  roomClient = DEFAULT_ROOM_CLIENT,
  initialMode = 'headless',
}) {
  const validation = useMemo(() => validateCaseStudyScenario(scenario), [scenario]);
  const canonical = scenario === INTERACTIVE_CLASSROOM_SCENARIO && validation.valid;
  const [mode, setMode] = useState(() => findClassroomMode(initialMode).id);
  const [notice, setNotice] = useState('Nothing is running yet. Start the class and every control on this page acts on a real room.');
  const [liveSession, setLiveSession] = useState(null);
  const [liveBusy, setLiveBusy] = useState(false);
  const [liveMessage, setLiveMessage] = useState('No class is running. Starting one is optional and takes a few seconds.');
  const [liveTeardownState, setLiveTeardownState] = useState('idle');
  const [roomVersion, setRoomVersion] = useState(0);
  const [acceptedFeatureLifecycle, setAcceptedFeatureLifecycle] = useState({ whiteboard: null, breakout: null });
  const [hostBreakoutView, setHostBreakoutView] = useState(-1);
  const roomSignatureRef = useRef('');
  const breakoutRoomsRef = useRef([]);
  const [participantLink, setParticipantLink] = useState('');
  const [participantLinks, setParticipantLinks] = useState([]);
  const [usedLinks, setUsedLinks] = useState(() => new Set());
  const [shareBusy, setShareBusy] = useState(false);
  const [shareMessage, setShareMessage] = useState('');
  const [shareFailed, setShareFailed] = useState(false);
  const [inviteReadiness, setInviteReadiness] = useState(() => readClassroomInviteReadiness());
  // Whether the class can mint an invitation yet. A control offered before
  // then is a button that does nothing.
  const [inviteReady, setInviteReady] = useState(false);
  const [roomControlsReady, setRoomControlsReady] = useState(false);
  const [learnerName, setLearnerName] = useState('');
  const [teacherNameInput, setTeacherNameInput] = useState('');
  const [micDevices, setMicDevices] = useState([]);
  const [cameraDevices, setCameraDevices] = useState([]);
  const roomParamsRef = useRef({});
  const roomInviteReadyRef = useRef(false);
  const roomControlsRef = useRef(null);
  const roomMessageSequenceRef = useRef(0);
  const liveSessionRef = useRef(null);
  const liveCleanupInFlightRef = useRef(null);
  const liveFinalizerInFlightRef = useRef(null);
  const liveUiMountedRef = useRef(true);
  const inviteRequestRef = useRef(null);

  const refreshInviteReadiness = useCallback((parameters) => {
    const next = readClassroomInviteReadiness(parameters);
    roomInviteReadyRef.current = next.ready;
    setInviteReadiness((current) => current.ready === next.ready && current.reason === next.reason ? current : next);
    if (next.ready) setInviteReady(true);
    return next;
  }, []);

  const launchLiveRoom = useCallback(async () => {
    if (liveBusy || liveSession) return;
    setLiveTeardownState('idle');
    setLiveBusy(true);
    setLiveMessage('Getting your class ready…');
    try {
      const next = await createClassroomManagedRoomSession({
        roomClient,
        teacherName: teacherNameInput.trim() || 'Teacher',
      });
      const runId = createRecipeRunId();
      const nextLiveSession = { ...next, runId, authorId: createClassroomRoomAuthorId(runId) };
      roomParamsRef.current = {};
      roomInviteReadyRef.current = false;
      setInviteReady(false);
      setInviteReadiness(readClassroomInviteReadiness());
      setShareFailed(false);
      roomSignatureRef.current = '';
      roomControlsRef.current = null;
      roomMessageSequenceRef.current = 0;
      breakoutRoomsRef.current = [];
      setAcceptedFeatureLifecycle({ whiteboard: null, breakout: null });
      setHostBreakoutView(-1);
      setRoomControlsReady(false);
      setParticipantLink('');
      setParticipantLinks([]);
      setUsedLinks(new Set());
      setShareMessage('');
      liveSessionRef.current = nextLiveSession;
      setLiveSession(nextLiveSession);
      setRoomVersion((value) => value + 1);
      setLiveMessage('Connecting the classroom to MediaSFU…');
      setNotice('The room is starting. Invitations unlock only after MediaSFU validates it.');
    } catch (error) {
      setLiveMessage(error?.message || 'The class could not be started.');
    } finally {
      setLiveBusy(false);
    }
  }, [liveBusy, liveSession, roomClient, teacherNameInput]);

  /**
   * A short fingerprint of the things this page actually draws.
   *
   * The bag is published many times a second and almost every publication
   * changes nothing anyone can see. Comparing this instead of re-rendering per
   * publication is what makes the difference between responsive and runaway.
   */
  const roomSignature = (parameters) => [
    parameters?.validated === true,
    parameters?.member || '',
    parameters?.videoAlreadyOn === true,
    parameters?.audioAlreadyOn === true,
    parameters?.isBackgroundModalVisible === true,
    parameters?.autoClickBackground === true,
    Array.isArray(parameters?.participants) ? parameters.participants.length : 0,
    Array.isArray(parameters?.requestList) ? parameters.requestList.length : 0,
    parameters?.whiteboardStarted === true,
    parameters?.whiteboardEnded === true,
    parameters?.breakOutRoomStarted === true,
    parameters?.breakOutRoomEnded === true,
    parameters?.videoSetting || '',
    parameters?.audioSetting || '',
    parameters?.recordStarted === true,
    parameters?.recordPaused === true,
    capsuleMediaPageKey(parameters),
    classroomPresentationSignature(parameters),
    classroomLiveFeatureSignature(parameters),
  ].join('|');

  const onRoomSource = useCallback((parameters) => {
    // An SDK publication can already be queued when the confirmed teardown
    // clears the session. Never let that late callback repopulate the durable
    // parent ref with a stopped stream/element graph from the ended room.
    if (!liveSessionRef.current) return;
    // Every publication updates the ref: the fields are snapshots of refs the
    // SDK reassigns, so a value read once and kept goes stale.
    roomParamsRef.current = parameters || {};
    // Keep a development-only window onto the live bag, matching the learner
    // shell. Multi-browser diagnostics can then prove pagination, presence and
    // room-duration state without writing room authorities or socket payloads
    // into reports. Production bundles never publish this reference.
    if (process.env.NODE_ENV !== 'production') {
      try { window.__classroomHostParams = parameters || {}; } catch (_) { /* unavailable */ }
    }
    // The invite control follows the room's own readiness, not the mere
    // existence of a session.
    refreshInviteReadiness(parameters || {});

    // But re-render only when something visible changed.
    //
    // The SDK publishes from inside its own render pass, so an unconditional
    // state update here closes a loop: render -> publish -> setState ->
    // render. The headless angle merely wasted renders on it, because nothing
    // of the SDK's is on screen to keep publishing; with the returned UI it was
    // fatal — the grid and pagination read through the bag on every render, so
    // the loop had no exit and the tab ran out of memory, reported as "Maximum
    // update depth exceeded" from inside SDK pagination.
    //
    // A signature ends the loop where a timer only slows it down: once the room
    // settles, the signature stops changing and the updates stop. Transitions
    // that matter — the room validating, a camera going on, a hand going up —
    // still land immediately rather than waiting for the refresh tick.
    const next = roomSignature(roomParamsRef.current);
    if (next === roomSignatureRef.current) return;
    roomSignatureRef.current = next;
    setRoomVersion((value) => value + 1);
  }, [refreshInviteReadiness]);

  const onRoomControls = useCallback((controls) => {
    if (!liveSessionRef.current) return;
    roomControlsRef.current = controls;
    setRoomControlsReady(Boolean(controls && typeof controls === 'object'));
  }, []);

  const publishClassroomFeatureEvent = useCallback((type, payload = {}) => {
    const active = liveSessionRef.current;
    if (!active) return Promise.resolve();
    if (type === 'whiteboard-open' || type === 'whiteboard-close') {
      setAcceptedFeatureLifecycle((current) => ({ ...current, whiteboard: type === 'whiteboard-open' }));
    }
    if (type === 'breakout-open' || type === 'breakout-close') {
      setAcceptedFeatureLifecycle((current) => ({ ...current, breakout: type === 'breakout-open' }));
      if (type === 'breakout-close') setHostBreakoutView(-1);
    }
    const sendChat = roomControlsRef.current?.sendChat;
    if (typeof sendChat !== 'function') return Promise.resolve();
    const sequence = roomMessageSequenceRef.current + 1;
    const message = formatClassroomRoomMessage({
      runId: active.runId,
      authorId: active.authorId,
      sequence,
      type,
      payload,
    });
    if (!message) return Promise.resolve();
    roomMessageSequenceRef.current = sequence;
    return Promise.resolve(sendChat(message)).catch(() => {
      // The SDK poll remains authoritative. This bounded room message is a
      // repaint signal for clients whose poll snapshot stays active after the
      // room has accepted the close.
    });
  }, []);

  const clearLocalLiveRoom = useCallback((expectedSession = null) => {
    // A delayed room-A finalizer must never clear room B after the teacher has
    // already launched it. Every headless bridge is keyed by runId; keep the
    // parent lifecycle boundary just as strict.
    if (expectedSession && liveSessionRef.current !== expectedSession) return false;
    liveSessionRef.current = null;
    inviteRequestRef.current?.abort();
    roomControlsRef.current = null;
    roomInviteReadyRef.current = false;
    roomMessageSequenceRef.current = 0;
    breakoutRoomsRef.current = [];
    setRoomControlsReady(false);
    roomParamsRef.current = {};
    if (process.env.NODE_ENV !== 'production') {
      try { delete window.__classroomHostParams; } catch (_) { /* unavailable */ }
    }
    roomSignatureRef.current = '';
    if (liveUiMountedRef.current) {
      setLiveSession(null);
      setParticipantLink('');
      setParticipantLinks([]);
      setUsedLinks(new Set());
      setShareMessage('');
      setShareFailed(false);
      setShareBusy(false);
      setInviteReady(false);
      setInviteReadiness(readClassroomInviteReadiness());
      setAcceptedFeatureLifecycle({ whiteboard: null, breakout: null });
      setHostBreakoutView(-1);
      setRoomVersion((value) => value + 1);
    }
    return true;
  }, []);

  const markLinkUsed = useCallback((url) => {
    if (!url) return;
    setUsedLinks((current) => {
      const next = new Set(current);
      next.add(url);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!liveSession || liveTeardownState !== 'idle') return;
    if (!inviteReadiness.ready) {
      setLiveMessage(inviteReady
        ? 'Connection interrupted. Waiting for the classroom connection to recover; the class has not been confirmed as ended.'
        : 'Connecting the classroom to MediaSFU…');
      return;
    }
    setLiveMessage('Your class is running. Nothing you do here is saved.');
    setNotice(mode === 'headless'
      ? 'The class is live. Polls, the board and media approvals below now reach everyone in the room.'
      : 'The class is live. Polls, the board, groups and backgrounds below now reach everyone in the room.');
  }, [inviteReadiness.ready, inviteReady, liveSession, liveTeardownState, mode]);

  const copyParticipantLink = useCallback(async (url = participantLink) => {
    if (!url) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        markLinkUsed(url);
        setShareMessage('Learner link copied. It is private and works once.');
      } else setShareMessage('Learner link is ready to copy from the link control.');
    } catch (_) { setShareMessage('Learner link is ready to copy from the link control.'); }
  }, [markLinkUsed, participantLink]);

  const createParticipantInvite = useCallback(async () => {
    const active = liveSessionRef.current;
    // A room full of people called "Guest" is a room nobody can teach in.
    const named = learnerName.trim();
    if (inviteRequestRef.current) return;
    if (!active || typeof active.createInvite !== 'function') {
      setShareFailed(true);
      setShareMessage('Start the class before creating a learner link.');
      return;
    }
    if (!refreshInviteReadiness(roomParamsRef.current).ready) {
      setShareFailed(false);
      setShareMessage('The classroom is still connecting. Link creation unlocks automatically when it is ready.');
      return;
    }
    const conflict = named ? findCapsuleInviteNameConflict(named, {
      hostName: roomParamsRef.current?.member,
      participants: roomParamsRef.current?.participants,
      invitations: participantLinks,
    }) : '';
    if (conflict) {
      setShareFailed(true);
      setShareMessage(`${named} is already in this class or has an invitation. Choose another name.`);
      return;
    }
    setShareBusy(true);
    setShareFailed(false);
    setShareMessage('Creating your learner link. Please wait; one click is enough.');
    const request = new AbortController();
    inviteRequestRef.current = request;
    let timeout;
    try {
      const result = await Promise.race([
        active.createInvite({ fresh: true, signal: request.signal, ...(named ? { assignedName: named } : {}) }),
        new Promise((_, reject) => {
          request.signal.addEventListener('abort', () => reject(Object.assign(new Error('Invitation request cancelled'), { code: 'INVITE_TIMEOUT' })), { once: true });
          timeout = window.setTimeout(() => request.abort(), CLASSROOM_INVITE_TIMEOUT_MS);
        }),
      ]);
      if (!liveUiMountedRef.current || liveSessionRef.current !== active) return;
      if (result?.success !== true || !result.data?.reference) {
        setShareFailed(true);
        setShareMessage(classroomInviteFailure(result?.data?.code));
        return;
      }
      const url = buildSolutionCapsuleParticipantLink({
        pack: 'interactive-classroom',
        reference: result.data.reference,
        mode,
        origin: typeof window === 'undefined' ? '' : window.location.origin,
      });
      setParticipantLink(url);
      setParticipantLinks((current) => [...current, Object.freeze({ url, name: named })]);
      setShareMessage(named
        ? `Link ready for ${named}. It expires with this room.`
        : 'One-time learner link ready. It expires with this room.');
      setLearnerName('');
    } catch (error) {
      if (!liveUiMountedRef.current || liveSessionRef.current !== active) return;
      setShareFailed(true);
      setShareMessage(classroomInviteFailure(request.signal.aborted ? 'INVITE_TIMEOUT' : error?.code));
    } finally {
      window.clearTimeout(timeout);
      if (inviteRequestRef.current === request) inviteRequestRef.current = null;
      if (liveUiMountedRef.current && liveSessionRef.current === active) setShareBusy(false);
    }
  }, [learnerName, mode, participantLinks, refreshInviteReadiness]);

  const finalizeLiveExit = useCallback((expectedSession = liveSessionRef.current) => {
    const activeSession = expectedSession;
    if (!activeSession || liveSessionRef.current !== activeSession) return Promise.resolve({ ok: true, stale: true });
    const currentFinalizer = liveFinalizerInFlightRef.current;
    if (currentFinalizer?.session === activeSession) return currentFinalizer.promise;
    if (liveUiMountedRef.current) {
      setLiveTeardownState('pending');
      setLiveBusy(true);
      setLiveMessage('Ending the class…');
    }
    const finalization = Promise.resolve().then(async () => {
      try {
        await activeSession.afterExit();
        const cleared = clearLocalLiveRoom(activeSession);
        if (!cleared) return { ok: true, stale: true };
        if (liveUiMountedRef.current) {
          setLiveTeardownState('confirmed');
          setLiveMessage('The class ended. Nothing was recorded and nothing was kept.');
        }
        return { ok: true };
      } catch (error) {
        if (liveUiMountedRef.current) {
          setLiveTeardownState('failed');
          setLiveMessage(error?.message || 'The class could not be confirmed as ended; it may still be running.');
        }
        return { ok: false, error: error?.message || 'The class could not be confirmed as ended; it may still be running.' };
      } finally {
        if (liveUiMountedRef.current) setLiveBusy(false);
      }
    });
    const ownedFinalizer = { session: activeSession, promise: finalization };
    liveFinalizerInFlightRef.current = ownedFinalizer;
    finalization.finally(() => { if (liveFinalizerInFlightRef.current === ownedFinalizer) liveFinalizerInFlightRef.current = null; });
    return finalization;
  }, [clearLocalLiveRoom]);

  const requestLiveCleanup = useCallback(() => {
    if (liveCleanupInFlightRef.current) return liveCleanupInFlightRef.current;
    const activeSession = liveSessionRef.current;
    if (!activeSession) return Promise.resolve({ ok: true });
    if (liveUiMountedRef.current) {
      setLiveTeardownState('pending');
      setLiveBusy(true);
      setLiveMessage('Ending the class…');
    }
    const cleanup = Promise.resolve().then(async () => {
      const controls = roomControlsRef.current;
      if (typeof controls?.leaveOrEnd === 'function') {
        const result = await controls.leaveOrEnd();
        if (result?.ok !== true) throw new Error(result?.error || 'The class could not be confirmed as ended; it may still be running.');
      }
      return finalizeLiveExit(activeSession);
    }).catch((error) => {
      if (liveUiMountedRef.current) {
        setLiveTeardownState('failed');
        setLiveMessage(error?.message || 'The class could not be confirmed as ended; it may still be running.');
        setLiveBusy(false);
      }
      return { ok: false, error: error?.message || 'The class could not be confirmed as ended; it may still be running.' };
    });
    liveCleanupInFlightRef.current = cleanup;
    cleanup.finally(() => { if (liveCleanupInFlightRef.current === cleanup) liveCleanupInFlightRef.current = null; });
    return cleanup;
  }, [finalizeLiveExit]);

  useEffect(() => {
    liveUiMountedRef.current = true;
    const cleanupOnUnload = () => { requestLiveCleanup(); };
    window.addEventListener('beforeunload', cleanupOnUnload);
    return () => {
      window.removeEventListener('beforeunload', cleanupOnUnload);
      liveUiMountedRef.current = false;
      inviteRequestRef.current?.abort();
      requestLiveCleanup();
    };
  }, [requestLiveCleanup]);

  // The SDK republishes only on a handful of events, and everything else in the
  // bag is a ref it keeps reassigning in place. Polling is still required for a
  // learner's vote to reach the teacher's screen, but an unchanged read must
  // not re-render this whole page (and, in returned-ui mode, the SDK room).
  useEffect(() => {
    if (!liveSession) return undefined;
    const timer = window.setInterval(() => {
      if (!liveUiMountedRef.current) return;
      refreshInviteReadiness(roomParamsRef.current);
      const next = roomSignature(roomParamsRef.current);
      if (next === roomSignatureRef.current) return;
      roomSignatureRef.current = next;
      setRoomVersion((value) => value + 1);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [liveSession, refreshInviteReadiness]);

  useEffect(() => {
    if (!liveSession || typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    let cancelled = false;
    navigator.mediaDevices.enumerateDevices().then((devices) => {
      if (cancelled) return;
      const of = (kind, label) => devices.filter((device) => device.kind === kind)
        .map((device, index) => ({ deviceId: device.deviceId, label: device.label || `${label} ${index + 1}` }));
      setMicDevices(of('audioinput', 'Microphone'));
      setCameraDevices(of('videoinput', 'Camera'));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [liveSession, roomVersion]);

  /*
   * Readiness is latched for the life of the class.
   *
   * Every field it is derived from — `validated`, `socket.connected`,
   * `device.loaded` — lives in a bag of refs the SDK reassigns and republishes
   * constantly, so a single publication that arrives mid-reassignment took the
   * lecture stage back to "Start the class and you appear here" while the class
   * was running and the teacher's camera was on. Caught in evidence: the run
   * asserted the camera was live and photographed the placeholder.
   */
  const liveMediaReady = getMediaReadiness(roomParamsRef.current).ready;
  const [everMediaReady, setEverMediaReady] = useState(false);
  useEffect(() => {
    if (!liveSession) { setEverMediaReady(false); return; }
    if (liveMediaReady) setEverMediaReady(true);
  }, [liveSession, liveMediaReady]);
  const mediaReady = Boolean(liveSession) && (liveMediaReady || everMediaReady);
  const classroomMediaPageKey = capsuleMediaPageKey(roomParamsRef.current);
  useEffect(() => {
    if (!mediaReady || !liveSession) return;
    const live = roomParamsRef.current || {};
    const pageBreakoutActive = (live.breakOutRoomStarted === true || live.breakoutRoomStarted === true)
      && live.breakOutRoomEnded !== true && live.breakoutRoomEnded !== true;
    // Outside breakouts this surface owns a wide learner rail, so raise the
    // SDK page capacity once. During a breakout the server/SDK event owns page
    // selection; do not manufacture or resume a target page before membership
    // publication reaches this client.
    if (pageBreakoutActive) return;
    void ensureCapsulePageLimit(roomParamsRef.current, CLASSROOM_MEDIA_PAGE_LIMIT, {
      reflow: true,
    });
  }, [classroomMediaPageKey, hostBreakoutView, liveSession, mediaReady]);
  const cameraOn = roomParamsRef.current.videoAlreadyOn === true;
  const microphoneOn = roomParamsRef.current.audioAlreadyOn === true;
  /*
   * Whether to project media, decided by what the teacher has switched on — not
   * by whether the SDK has prepared a card for it. The SDK can publish an
   * identity placeholder (`CapsuleMiniCard`) and no video card for a camera that
   * is demonstrably running, which is how a live class showed the "you appear
   * here" stand-in over a running camera.
   */
  const mediaPresentationReady = mediaReady
    && (cameraOn || microphoneOn || hasClassroomMedia(roomParamsRef.current, 'instructor'));
  const features = readClassroomFeatures(roomParamsRef.current);
  const breakoutActive = acceptedFeatureLifecycle.breakout ?? features.breakout.active;
  const authoritativeHostBreakoutRoom = Number(features.breakout.currentRoom);
  useEffect(() => {
    if (!features.isHost) return;
    const nextRoom = breakoutActive && Number.isInteger(authoritativeHostBreakoutRoom)
      ? authoritativeHostBreakoutRoom
      : -1;
    setHostBreakoutView((current) => (current === nextRoom ? current : nextRoom));
  }, [authoritativeHostBreakoutRoom, breakoutActive, features.isHost]);
  if (Array.isArray(features.breakout.rooms) && features.breakout.rooms.length) {
    breakoutRoomsRef.current = features.breakout.rooms;
  }
  const breakoutRooms = breakoutActive ? breakoutRoomsRef.current : [];
  const breakoutMembers = (room) => (Array.isArray(room)
    ? room : room?.participants || room?.members || room?.users || []);
  // A successful room action is authoritative immediately. MediaSFU mutates
  // its ref-backed parameter bag after the acknowledgement and may not publish
  // that snapshot until a later room event; waiting for it left the picker
  // closed while the teaching stage still claimed the board was away. Feed the
  // accepted lifecycle into the resolver, just as the learner surface does for
  // the room's `whiteboardUpdated` event. The inverse action is included so a
  // closed board cannot linger as a stale synthetic screen card.
  const classroomPresentation = resolveClassroomPresentation(
    roomParamsRef.current,
    undefined,
    undefined,
    typeof acceptedFeatureLifecycle.whiteboard === 'boolean'
      ? { whiteboardActive: acceptedFeatureLifecycle.whiteboard }
      : {},
  );
  // Both custom layouts own their teaching stage. A shared screen or board
  // must replace the teacher camera there in headless as well as hybrid mode;
  // limiting promotion to the hybrid tab left headless screen sharing active
  // but invisible.
  const stagePresentationActive = mode !== 'returned-ui' && classroomPresentation.active;
  const hybridPresentationActive = mode === 'bridge' && classroomPresentation.active;
  const screenShareOn = classroomPresentation.kind === 'screen' && classroomPresentation.isLocal;
  const others = features.participants.filter((participant) => participant?.name !== features.member);
  const learners = others.filter((participant) => !isSigningAvatar(participant));
  const visibleLearnerNames = classroomLearnerViewNames(
    others,
    breakoutRooms,
    breakoutActive,
    hostBreakoutView,
  );
  const visibleLearnerNamesKey = visibleLearnerNames.join('|');
  const visibleLearnerNameSet = useMemo(
    () => new Set(visibleLearnerNames),
    // The roster arrays are rebuilt frequently by the SDK. Their semantic
    // names, not the array identity, own this grid selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleLearnerNamesKey],
  );
  const matchVisibleLearner = useCallback(
    (state) => !state.isSelf && visibleLearnerNameSet.has(state.name),
    [visibleLearnerNameSet],
  );
  const matchLocalMember = useCallback((state) => state.isSelf, []);
  const learnerInviteNameConflict = learnerName.trim() ? findCapsuleInviteNameConflict(learnerName, {
    hostName: features.member,
    participants: features.participants,
    invitations: participantLinks,
  }) : '';
  const chatSocketReady = Boolean(getUsableChatSocket(roomParamsRef.current));

  const runRoomControl = useCallback((name) => {
    const action = roomControlsRef.current?.[name];
    if (typeof action !== 'function') return;
    Promise.resolve(action()).catch(() => {
      if (liveUiMountedRef.current) setLiveMessage('That control could not be applied; the class is still running.');
    });
  }, []);

  const changeHostBreakoutView = useCallback(async (roomIndex) => {
    const outcome = await visitClassroomBreakout(roomParamsRef.current, roomIndex);
    if (outcome.ok) {
      setNotice(roomIndex < 0
        ? 'Returning to the main lobby…'
        : `Joining group ${roomIndex + 1}… Their media will appear after the room confirms the move.`);
    } else {
      setNotice(outcome.error);
    }
  }, []);

  // Switching build style re-mounts the room engine, and re-mounting it would
  // ask the room service for a second room. So the choice is made before the
  // class starts, and the reason is said out loud rather than left to a
  // disabled button nobody can explain.
  const changeMode = useCallback((next) => {
    if (liveSession) {
      setNotice('End the class first — switching how it is built starts a fresh room.');
      return;
    }
    setMode(findClassroomMode(next).id);
  }, [liveSession]);

  const featureMessage = useCallback((message) => { if (message) setNotice(message); }, []);
  const usesHeadlessEngine = mode !== 'returned-ui';
  // Both custom surfaces share the same headless room engine. Once the host
  // moves between breakout pages, keep the SDK page and paused-stream state in
  // sync for either presentation style; this is media lifecycle, not UI mode.
  useClassroomBreakoutPage(roomParamsRef.current, usesHeadlessEngine && mediaReady);

  if (!canonical) return <section className="classroom-experience classroom-experience--unavailable" role="status"><h2>Interactive Classroom unavailable</h2><p>The supplied scenario did not match the canonical guide-only contract.</p></section>;

  return (
    <section className="classroom-experience" aria-labelledby="classroom-experience-title" data-testid="interactive-classroom-experience" data-mode={mode} data-room-updates={roomVersion}>
      <header className="classroom-experience__hero">
        <div><p>Premium React reference · inclusive learning studio</p><h2 id="classroom-experience-title">Interactive Classroom</h2><span>One teaching surface for live video, polls, a shared board, groups, backgrounds and recording. Start a class and use it.</span></div>
        <aside><strong>NOTHING IS KEPT</strong><span>No class list, recordings or answers</span><small>Starting a class is optional and it closes with this tab.</small></aside>
      </header>

      {/* Pick the integration before starting a room. Switching after a class
          is live intentionally requires teardown, so putting this decision
          below the live surface made it arrive too late. */}
      <section className="classroom-experience__approaches" aria-labelledby="classroom-approaches-title">
        <h3 id="classroom-approaches-title">Three ways to build this</h3>
        <p>
          Same class, same features, same MediaSFU behind all three. What you pick here is only how
          much of the screen you draw yourself — then start the class below and teach with it.
        </p>
        <ClassroomIntegrationSwitch mode={mode} onChange={changeMode} />
        <aside className="classroom-experience__meeting-callout" aria-label="Complete meeting experience">
          <div>
            <strong>Want the full meeting room instead of a teaching one?</strong>
            <span>This page is a focused classroom — teaching controls only. MediaSFU Meetings is the complete room experience: every media control, chat, screen share, recording and collaboration tool, already assembled and ready to use.</span>
          </div>
          <a href="/meeting">Open Meetings <span aria-hidden="true">→</span></a>
        </aside>
      </section>

      <section
        className="classroom-experience__live-room"
        aria-label="Live classroom controls"
        data-teardown-state={liveTeardownState}
        data-media-state={liveSession ? (mediaPresentationReady ? 'sdk-media' : 'compact-placeholder') : 'not-started'}
      >
        <div>
          <strong>Start a class anyone can join</strong>
          <p>Up to two hours · one teacher and up to {CLASSROOM_LEARNER_CAPACITY} learners.</p>
        </div>
        {!liveSession ? (
          <label className="classroom-experience__invite-name classroom-experience__teacher-name">
            <span>Your name</span>
            <input
              type="text"
              value={teacherNameInput}
              maxLength={10}
              placeholder="Teacher"
              onChange={(event) => setTeacherNameInput(event.target.value)}
            />
          </label>
        ) : null}
        {/* One control, unmistakable, in the same place either way. It was a
            plain button among other plain buttons, so on a running class it was
            not obvious how to stop — or, before one, how to start. */}
        {liveSession ? (
          <button
            type="button"
            className="classroom-experience__lifecycle is-end"
            disabled={liveBusy}
            onClick={() => { void requestLiveCleanup(); }}
          >
            <span aria-hidden="true">■</span> End the class
          </button>
        ) : (
          <button
            type="button"
            className="classroom-experience__lifecycle is-start"
            data-tour="classroom-start"
            disabled={liveBusy}
            onClick={() => { void launchLiveRoom(); }}
          >
            <span aria-hidden="true">▶</span> Start the class
          </button>
        )}
        <p>{liveMessage}</p>
        {liveSession ? (
          <div className="classroom-experience__invite" role="group" aria-label="Invite a learner">
            {/* Naming the invitation is what stops a room of people all called
                "Guest" — the room client already accepts an assigned name. */}
            <label className="classroom-experience__invite-name">
              <span>Who is it for</span>
              <input
                type="text"
                value={learnerName}
                maxLength={24}
                placeholder="Optional name"
                aria-invalid={Boolean(learnerInviteNameConflict)}
                aria-describedby={learnerInviteNameConflict ? 'classroom-invite-name-error' : undefined}
                onChange={(event) => setLearnerName(event.target.value)}
              />
              {learnerInviteNameConflict ? (
                <small id="classroom-invite-name-error">That name is already in this class or on an invitation.</small>
              ) : null}
            </label>
            <button type="button" disabled={shareBusy || liveBusy || !inviteReadiness.ready} aria-busy={shareBusy || !inviteReadiness.ready} aria-describedby="classroom-invite-status" onClick={() => { void createParticipantInvite(); }}>
              {shareBusy || !inviteReadiness.ready ? <Loader2 size={15} aria-hidden="true" className="classroom-experience__invite-spinner" /> : null}
              {shareBusy ? 'Creating learner link…' : !inviteReadiness.ready ? 'Waiting for classroom…' : shareFailed ? 'Retry learner link' : 'Create learner link'}
            </button>
            <div id="classroom-invite-status" className="classroom-experience__invite-status" role={shareFailed ? 'alert' : 'status'} aria-atomic="true" data-state={shareFailed ? 'error' : shareBusy || !inviteReadiness.ready ? 'pending' : 'ready'}>
              <strong>{shareFailed ? 'Link not confirmed' : shareBusy ? 'Creating your link' : !inviteReadiness.ready ? 'Connecting your classroom' : 'Ready to invite learners'}</strong>
              <span>{shareBusy || shareFailed ? shareMessage : !inviteReadiness.ready ? `${inviteReadiness.reason} This control unlocks automatically; no repeated clicks are needed.` : shareMessage || 'Create one private, single-use link for each learner.'}</span>
            </div>
          </div>
        ) : null}
        {/* New tab + Copy, like the auction share row. A bare same-tab anchor
            navigated the teacher out of the classroom they were running. */}
        {participantLinks.length ? (
          <ul className="classroom-experience__share-list" aria-label="Learner invitations you have created">
            {participantLinks.map((entry, index) => {
              const used = usedLinks.has(entry.url);
              return (
                <li key={entry.url} className="classroom-experience__share-ready" data-testid="classroom-share-row" data-used={used ? 'true' : 'false'}>
                  <span className="classroom-experience__share-identity" aria-label={used ? 'Invitation copied or opened' : 'Invitation ready'}>
                    <i className="classroom-experience__share-check" aria-hidden="true">
                      {used ? <Check size={15} /> : index + 1}
                    </i>
                    <small>{used ? 'USED' : 'READY'}</small>
                  </span>
                  <div className="classroom-experience__share-detail">
                    <strong>{entry.name ? `Learner link · ${entry.name}` : `Learner link ${index + 1}`}</strong>
                    <small>{used ? 'Copied or opened · do not send it to somebody else' : 'Private, single-use · expires with this class'}</small>
                    <span
                      className="classroom-experience__share-url"
                      title={entry.url}
                      aria-label={entry.name ? `Invitation link for ${entry.name}` : `Learner invitation link ${index + 1}`}
                    >
                      {compactClassroomInviteUrl(entry.url)}
                    </span>
                  </div>
                  <div className="classroom-experience__share-actions">
                    <button type="button" data-used={used ? 'true' : 'false'} onClick={() => { void copyParticipantLink(entry.url); }}>
                      {used ? <Check aria-hidden="true" size={14} /> : <Copy aria-hidden="true" size={14} />}
                      {used ? 'Copied' : 'Copy link'}
                    </button>
                    <a href={entry.url} target="_blank" rel="noreferrer" aria-label="Open learner link" onClick={() => markLinkUsed(entry.url)}>
                      <ExternalLink aria-hidden="true" size={14} /> Open
                    </a>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
        {liveSession && usesHeadlessEngine ? (
          <div className="classroom-experience__media-controls" role="group" aria-label="Classroom media controls">
            <button
              type="button"
              className={cameraOn ? 'is-active' : ''}
              aria-label={cameraOn ? 'Camera on' : 'Camera off'}
              disabled={liveBusy || !roomControlsReady || !mediaReady}
              onClick={() => runRoomControl('toggleCamera')}
            >
              {cameraOn ? <Camera aria-hidden="true" size={14} /> : <CameraOff aria-hidden="true" size={14} />}
              <span>{cameraOn ? 'Camera on' : 'Camera off'}</span>
            </button>
            <button
              type="button"
              className={microphoneOn ? 'is-active' : ''}
              aria-label={microphoneOn ? 'Mic on' : 'Mic off'}
              disabled={liveBusy || !roomControlsReady || !mediaReady}
              onClick={() => runRoomControl('toggleMic')}
            >
              {microphoneOn ? <Mic aria-hidden="true" size={14} /> : <MicOff aria-hidden="true" size={14} />}
              <span>{microphoneOn ? 'Mic on' : 'Mic off'}</span>
            </button>
            <button
              type="button"
              className={screenShareOn ? 'is-active' : ''}
              aria-label={screenShareOn ? 'Stop sharing screen' : 'Share screen'}
              aria-pressed={screenShareOn}
              disabled={liveBusy || !roomControlsReady || !mediaReady}
              onClick={() => runRoomControl('toggleScreenShare')}
            >
              {screenShareOn
                ? <ScreenShareOff aria-hidden="true" size={14} />
                : <MonitorUp aria-hidden="true" size={14} />}
              <span>{screenShareOn ? 'Stop sharing' : 'Share screen'}</span>
            </button>

            {/* Switching device matters more than toggling it: the browser's
                default is routinely the wrong microphone. */}
            {micDevices.length > 1 ? (
              <label className="classroom-experience__device">
                <span>Microphone</span>
                <select
                  disabled={!roomControlsReady}
                  onChange={(event) => roomControlsRef.current?.selectMic?.(event.target.value)}
                >
                  {micDevices.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
                  ))}
                </select>
              </label>
            ) : null}
            {cameraDevices.length > 1 ? (
              <label className="classroom-experience__device">
                <span>Camera</span>
                <select
                  disabled={!roomControlsReady}
                  onChange={(event) => roomControlsRef.current?.selectCamera?.(event.target.value)}
                >
                  {cameraDevices.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        ) : null}
        {liveSession && usesHeadlessEngine ? (
          <Suspense fallback={null}>
            <CapsuleHeadlessRoom
              key={liveSession.runId}
              mediaCardVariant="capsule"
              joinOptions={liveSession.joinOptions}
              credentials={liveSession.credentials}
              createMediaSFURoom={liveSession.roomAdapter}
              onAfterExit={() => finalizeLiveExit(liveSession)}
              sourceParameters={roomParamsRef.current}
              onSourceParameters={onRoomSource}
              onControls={onRoomControls}
              onControlError={(error) => setLiveMessage(error)}
            />
          </Suspense>
        ) : null}
      </section>

      <div className="classroom-experience__statusbar">
        <span><i /> {liveSession ? (inviteReadiness.ready ? 'CLASS RUNNING' : inviteReady ? 'RECONNECTING' : 'CLASS STARTING') : 'NOT STARTED'}</span>
        <b>{liveSession ? `${learners.length} ${learners.length === 1 ? 'LEARNER' : 'LEARNERS'}` : 'NOBODY HAS JOINED'}</b>
        <span>ROOM <strong>{CLASSROOM_ROOM_CAPACITY} PEOPLE</strong></span>
        <span>BOARD <strong>{classroomWhiteboardStatus(roomParamsRef.current).toUpperCase()}</strong></span>
        <span>GROUPS <strong>{breakoutActive ? 'SPLIT' : 'TOGETHER'}</strong></span>
      </div>

      <div
        className="classroom-experience__mode-panel"
        id="classroom-mode-panel"
        role="tabpanel"
        aria-labelledby={`classroom-mode-${mode}`}
      >
        {mode === 'returned-ui' ? (
          <section
            className="classroom-experience__returned-shell"
            aria-labelledby="classroom-returned-title"
            data-room-presentation-kind={classroomPresentation.kind}
          >
            <header className="classroom-experience__returned-head">
              <div>
                <p>Tab 2 · MediaSFU draws the screen</p>
                <h3 id="classroom-returned-title">The complete room, fitted to your teaching console</h3>
                <span>MediaSFU owns the layout and every window; the cards, controls and messages inside them are this page’s.</span>
              </div>
              <strong>{liveSession ? (inviteReadiness.ready ? 'Room connected' : inviteReady ? 'Reconnecting room' : 'Connecting room') : 'Ready when you are'}</strong>
            </header>
            {liveSession ? (
              <Suspense fallback={<div className="classroom-experience__mode-gate">Preparing the MediaSFU classroom…</div>}>
                <ClassroomReturnedUiRoom
                  key={liveSession.runId}
                  joinOptions={liveSession.joinOptions}
                  credentials={liveSession.credentials}
                  createMediaSFURoom={liveSession.roomAdapter}
                  onSourceParameters={onRoomSource}
                  onControls={onRoomControls}
                  onControlError={(error) => setLiveMessage(error)}
                />
              </Suspense>
            ) : (
              <p className="classroom-experience__mode-gate" data-testid="classroom-returned-ui-gate">
                Start the class and MediaSFU’s own screen appears here, drawn with this page’s cards,
                buttons and messages instead of its default ones.
              </p>
            )}
          </section>
        ) : (
          <>
            <section className={`classroom-experience__lecture${stagePresentationActive ? ' is-presenting' : ''}`} aria-labelledby="classroom-lecture-title">
              <div className="classroom-experience__stage">
                <header>
                  <span>{liveSession ? 'LIVE CLASS' : 'NOT STARTED'}</span>
                  <b>{chatSocketReady ? 'CONNECTED' : '—'}</b>
                </header>
                <div className="classroom-experience__teacher">
                  {stagePresentationActive
                    ? <ClassroomPresentationSurface presentation={classroomPresentation} ready={mediaReady} className="classroom-experience__presentation" />
                    : mediaPresentationReady
                    ? <ClassroomMediaProjection parameters={roomParamsRef.current} ready role="instructor" label="Instructor live media" className="classroom-experience__prepared-media" />
                    : <><i aria-hidden="true">T</i><div><strong>You are the teacher</strong><small>{mediaReady ? 'Turn on your camera or microphone to appear here' : 'Start the class and you appear here'}</small></div></>}
                  <em>Live</em>
                </div>
                <footer>
                  <strong id="classroom-lecture-title">{liveSession ? 'Live classroom' : 'Your teaching stage'}</strong>
                  <span>{liveSession ? 'Video, the shared board and screen shares appear here' : 'Start a class to begin'}</span>
                </footer>
              </div>

              {/* The class itself, on camera.
                *
                * The stage above projects the instructor, which is right for the
                * lecture but left the teacher unable to see anybody else: a
                * learner could turn their camera on and appear nowhere, in a
                * product whose whole point is that a class is two-way. The
                * roster beside it lists names, and a name is not a face.
                *
                * Self is excluded because the teacher is already the stage. */}
              <aside className="classroom-experience__learner-rail" aria-label="Learner strip">
                <header>
                  <div><span>CLASS VIEW</span><strong>{hostBreakoutView >= 0 ? `Learner strip · Group ${hostBreakoutView + 1}` : breakoutActive ? 'Learner strip · Main lobby' : 'Learner strip · All learners'}</strong></div>
                  <b>{visibleLearnerNames.length}/{CLASSROOM_LEARNER_CAPACITY}</b>
                </header>
                {usesHeadlessEngine && breakoutActive ? (
                  <nav className="classroom-experience__breakout-nav" aria-label="Visit breakout rooms">
                    <button
                      type="button"
                      className={hostBreakoutView < 0 ? 'is-current' : ''}
                      aria-pressed={hostBreakoutView < 0}
                      onClick={() => { void changeHostBreakoutView(-1); }}
                    >Main lobby</button>
                    {breakoutRooms.map((room, index) => (
                      <button
                        type="button"
                        key={`host-breakout-${index + 1}`}
                        className={hostBreakoutView === index ? 'is-current' : ''}
                        aria-pressed={hostBreakoutView === index}
                        onClick={() => { void changeHostBreakoutView(index); }}
                      >Group {index + 1}<small>{breakoutMembers(room).length}</small></button>
                    ))}
                    {!breakoutRooms.length ? <span>Preparing group views…</span> : null}
                  </nav>
                ) : null}
                {liveSession ? (
                  <div className="classroom-experience__class-media">
                    {stagePresentationActive && cameraOn ? (
                      <div className="classroom-experience__self-preview" aria-label="Your camera preview">
                        <span>YOU · LIVE</span>
                        <CapsuleMediaGrid
                          parameters={roomParamsRef.current}
                          ready={mediaReady}
                          label="Your camera preview"
                          match={matchLocalMember}
                          maxParticipants={1}
                          emptyLabel="Your camera is on; the preview is catching up."
                        />
                      </div>
                    ) : null}
                    <CapsuleMediaGrid
                      parameters={roomParamsRef.current}
                      ready={mediaReady}
                      label="The class"
                      className="classroom-experience__class-grid"
                      match={matchVisibleLearner}
                      participantOrder={visibleLearnerNames}
                      placeholderParticipants={visibleLearnerNames}
                      maxParticipants={CLASSROOM_LEARNER_CAPACITY}
                      maxColumns={2}
                      streamPageIndex={breakoutActive
                        ? (hostBreakoutView < 0 ? 0 : Math.max(0, Number(roomParamsRef.current.mainRoomsLength) || 0) + hostBreakoutView)
                        : null}
                      /* This grid is everybody *except* the teacher, so the old
                         "nobody has turned a camera on yet" sat directly beneath
                         the teacher's own live tile and read as a contradiction.
                         Say which of the two ordinary states this is. */
                      emptyLabel={hostBreakoutView >= 0
                        ? `Group ${hostBreakoutView + 1} has no live camera or microphone yet.`
                        : breakoutActive && !visibleLearnerNames.length
                        ? 'No learners are waiting in the main lobby.'
                        : breakoutActive
                        ? 'Learners are waiting in the main lobby. Nobody has turned a camera or microphone on yet.'
                        : learners.length
                        ? 'Learners are here. Nobody has turned a camera or microphone on yet.'
                        : 'Learners appear here as they join.'}
                    />
                  </div>
                ) : (
                  <p className="classroom-experience__rail-empty">Start the class, then share a learner link.</p>
                )}
                <div className="classroom-experience__roster" aria-label="Who is in the class">
                  <header><strong>Attendance</strong><span>{learners.length} here</span></header>
                  {learners.length ? learners.slice(0, CLASSROOM_LEARNER_CAPACITY).map((participant) => (
                    <article key={participant.id || participant.name}>
                      <i>{String(participant.name || '?').slice(0, 1).toUpperCase()}</i>
                      <span><strong>{participant.name}</strong><small>{participant.muted ? 'mic off' : 'mic on'}</small></span>
                      <em>{participant.breakRoom >= 0 ? `Group ${'ABC'[participant.breakRoom] || participant.breakRoom + 1}` : ''}</em>
                    </article>
                  )) : (
                    <p className="classroom-experience__roster-empty">
                      {liveSession ? 'People appear here as they join.' : 'Nobody is in the class yet.'}
                    </p>
                  )}
                </div>
              </aside>
            </section>

            {mode === 'bridge'
              ? <ClassroomBridgePanels parameters={roomParamsRef.current} revision={roomVersion} onFeatureMessage={featureMessage} sessionLive={Boolean(liveSession)} promotedPresentationKind={hybridPresentationActive ? classroomPresentation.kind : 'none'} />
              : <ClassroomHeadlessStudio parameters={roomParamsRef.current} revision={roomVersion} onFeatureMessage={featureMessage} onFeatureEvent={publishClassroomFeatureEvent} live={Boolean(liveSession)} showBreakoutControls />}
          </>
        )}
      </div>

      <p className="classroom-experience__notice" role="status" aria-live="polite">{notice}</p>
      <details className="classroom-experience__contract"><summary>Open the canonical classroom workbench</summary><p>The premium surface and technical guide resolve from the same frozen scenario, evidence ids, and teardown contract.</p><CaseStudyWorkbench scenario={scenario} embedded /></details>
    </section>
  );
}
