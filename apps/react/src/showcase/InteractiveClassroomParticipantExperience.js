import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SolutionCapsuleParticipantExperience from './SolutionCapsuleParticipantExperience';
import {
  ClassroomHybridParticipantMedia,
  classroomBreakoutMediaView,
  classroomPresentationSignature,
  classroomWhiteboardAccess,
  classroomWhiteboardStatus,
  resolveClassroomPresentation,
} from './ClassroomMediaProjection';
import { parseClassroomRoomMessage } from './InteractiveClassroomExperience';
import ClassroomBackgroundControl from './ClassroomBackgroundControl';
import { CLASSROOM_ROOM_CAPACITY } from './classroomCapacity';
import {
  classroomLiveFeatureSignature,
  readClassroomFeatures,
  classroomPollId,
  voteInClassroomPoll,
  readPollView,
} from './classroomLiveFeatures';
import './InteractiveClassroomParticipantExperience.css';

const CLASSROOM_PARTICIPANT_MODES = Object.freeze({
  headless: Object.freeze({
    id: 'headless',
    label: 'Custom classroom',
    eyebrow: 'Custom learner view',
    detail: 'Purpose-built class controls over MediaSFU realtime media.',
  }),
  bridge: Object.freeze({
    id: 'bridge',
    label: 'Hybrid classroom',
    eyebrow: 'Hybrid learner view',
    detail: 'Custom learning tools and MediaSFU room components together.',
  }),
  'returned-ui': Object.freeze({
    id: 'returned-ui',
    label: 'MediaSFU UI classroom',
    eyebrow: 'MediaSFU UI learner view',
    detail: 'The room integration selected by your teacher, with a focused learner seat.',
  }),
});

export function normalizeClassroomParticipantMode(value) {
  return CLASSROOM_PARTICIPANT_MODES[value] || CLASSROOM_PARTICIPANT_MODES.headless;
}

/** Kept for the shared capsule room-chat protocol, which other surfaces use. */
function firstClassroomRunId(parameters = {}) {
  const messages = Array.isArray(parameters.messages) ? parameters.messages : [];
  for (const entry of messages) {
    const parsed = parseClassroomRoomMessage(entry?.message);
    if (parsed?.runId) return parsed.runId;
  }
  return '';
}

/** Latest host-authored poll lifecycle signal in this room, if any. */
export function latestClassroomPollLifecycle(messages = []) {
  let latest = null;
  (Array.isArray(messages) ? messages : []).forEach((entry) => {
    const parsed = parseClassroomRoomMessage(entry?.message);
    if (!parsed || !parsed.authorId.startsWith('classroom-host-')
      || (parsed.type !== 'poll-open' && parsed.type !== 'poll-close')) return;
    if (!latest || parsed.sequence > latest.sequence) latest = parsed;
  });
  return latest;
}

/** Latest accepted teacher lifecycle signal for a room-owned feature. */
export function latestClassroomFeatureLifecycle(messages = [], feature) {
  const allowed = feature === 'whiteboard'
    ? new Set(['whiteboard-open', 'whiteboard-close'])
    : feature === 'breakout'
      ? new Set(['breakout-open', 'breakout-close'])
      : new Set();
  let latest = null;
  (Array.isArray(messages) ? messages : []).forEach((entry) => {
    const parsed = parseClassroomRoomMessage(entry?.message);
    if (!parsed || !parsed.authorId.startsWith('classroom-host-') || !allowed.has(parsed.type)) return;
    if (!latest || parsed.sequence > latest.sequence) latest = parsed;
  });
  return latest;
}

function ClassroomParticipantSurface({ parameters = {}, controls, status, integrationMode = 'headless' }) {
  const mode = normalizeClassroomParticipantMode(integrationMode);
  const classEnded = status === 'ended';
  const reconnecting = status === 'reconnecting';
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState('');
  const [revision, setRevision] = useState(0);
  const roomSignatureRef = useRef('');
  // Same reason as the teacher's page: the bag is refreshed in place, so
  // without a tick a poll the teacher opens never appears here.
  useEffect(() => {
    if (status !== 'ready') return undefined;
    const refreshIfChanged = () => {
      const next = `${classroomLiveFeatureSignature(parameters)}|${classroomPresentationSignature(parameters)}`;
      if (next === roomSignatureRef.current) return;
      roomSignatureRef.current = next;
      setRevision((value) => value + 1);
    };
    refreshIfChanged();
    const timer = window.setInterval(refreshIfChanged, 1500);
    return () => window.clearInterval(timer);
  }, [parameters, status]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const features = useMemo(() => readClassroomFeatures(parameters), [parameters, revision]);
  // The closed poll too — a result that vanishes the moment it is decided is
  // no result at all.
  const roomPoll = features.displayPoll || features.poll;
  const lastPollRef = useRef(null);
  const pollLifecycleRef = useRef(null);
  const whiteboardLifecycleRef = useRef(null);
  const breakoutLifecycleRef = useRef(null);
  const observedPollLifecycle = latestClassroomPollLifecycle(features.messages);
  const observedWhiteboardLifecycle = latestClassroomFeatureLifecycle(features.messages, 'whiteboard');
  const observedBreakoutLifecycle = latestClassroomFeatureLifecycle(features.messages, 'breakout');
  if (observedPollLifecycle
    && (!pollLifecycleRef.current || observedPollLifecycle.sequence > pollLifecycleRef.current.sequence)) {
    pollLifecycleRef.current = observedPollLifecycle;
  }
  if (observedWhiteboardLifecycle
    && (!whiteboardLifecycleRef.current || observedWhiteboardLifecycle.sequence > whiteboardLifecycleRef.current.sequence)) {
    whiteboardLifecycleRef.current = observedWhiteboardLifecycle;
  }
  if (observedBreakoutLifecycle
    && (!breakoutLifecycleRef.current || observedBreakoutLifecycle.sequence > breakoutLifecycleRef.current.sequence)) {
    breakoutLifecycleRef.current = observedBreakoutLifecycle;
  }
  const whiteboardLifecycle = whiteboardLifecycleRef.current;
  const breakoutLifecycle = breakoutLifecycleRef.current;
  if (roomPoll) lastPollRef.current = roomPoll;
  // Some participant publications remove the entire polls list immediately
  // after close. Retain only the last poll that this learner actually saw,
  // and only while the authenticated host lifecycle says it is closed.
  const poll = roomPoll || (pollLifecycleRef.current?.type === 'poll-close' ? lastPollRef.current : null);
  const pollId = classroomPollId(poll);
  const roomPollLifecycle = pollLifecycleRef.current;
  const sourcePollView = readPollView(poll, { member: parameters?.member || '', isHost: false });
  // `endPoll` can leave a participant's poll object marked active after the
  // host and room tally have moved to ended. The host's versioned room message
  // is the explicit repaint signal: it prevents another vote and reveals only
  // the tally already present on the room poll.
  const pollView = roomPollLifecycle?.type === 'poll-close' && sourcePollView.open
    ? { ...sourcePollView, open: false, canVote: false, showResults: true }
    : sourcePollView;
  /*
   * Once in class, stay in class.
   *
   * `features.ready` is re-derived from the source-parameter bag every 1.5s,
   * and the bag is a snapshot of refs the SDK reassigns — so a publication that
   * momentarily lacks `validated` flipped a learner who was demonstrably
   * connected back to "JOINING", with the ballot greying out under their hand.
   * Caught in evidence: the seat read "IN CLASS" and the screenshot a second
   * later read "JOINING", with the connection itself never dropping.
   *
   * The shell's own `status` is the honest connection signal, so readiness is
   * latched within a connection and cleared when the connection actually ends.
   */
  const [everReady, setEverReady] = useState(false);
  useEffect(() => {
    if (status !== 'ready') { setEverReady(false); return; }
    if (features.ready) setEverReady(true);
  }, [status, features.ready]);
  const roomReady = status === 'ready' && (features.ready || everReady);
  const whiteboardActive = whiteboardLifecycle
    ? whiteboardLifecycle.type === 'whiteboard-open'
    : features.whiteboard.active;
  const rawBoardStatus = classroomWhiteboardStatus(parameters);
  const rawBoardAccess = classroomWhiteboardAccess(parameters);
  const boardStatus = whiteboardActive ? rawBoardStatus : 'away';
  const boardAccess = whiteboardActive
    ? rawBoardAccess
    : Object.freeze({ active: false, canEdit: false, role: 'inactive' });
  const rawPresentationKind = resolveClassroomPresentation(parameters).kind;
  const presentationKind = !whiteboardActive && rawPresentationKind === 'whiteboard'
    ? 'none' : rawPresentationKind;
  const breakoutActive = breakoutLifecycle
    ? breakoutLifecycle.type === 'breakout-open'
    : features.breakout.active;
  // MediaSFU's breakout helper exposes `hostNewRoom` as `currentRoom`; that is
  // the room the teacher is visiting, not this learner's assignment. Resolve
  // from the learner's own breakOutRoom/roster so a host visiting Group 1 does
  // not make every learner announce Group 1.
  const observedBreakoutRoom = classroomBreakoutMediaView(parameters).roomIndex;
  const lastBreakoutRoomRef = useRef(-1);
  const lastBreakoutRoomsRef = useRef([]);
  if (breakoutActive && observedBreakoutRoom >= 0) lastBreakoutRoomRef.current = observedBreakoutRoom;
  if (breakoutActive && Array.isArray(features.breakout?.rooms) && features.breakout.rooms.length) {
    lastBreakoutRoomsRef.current = features.breakout.rooms;
  }
  if (!breakoutActive) {
    lastBreakoutRoomRef.current = -1;
    lastBreakoutRoomsRef.current = [];
  }
  const breakoutRoom = breakoutActive
    ? (observedBreakoutRoom >= 0 ? observedBreakoutRoom : lastBreakoutRoomRef.current)
    : -1;
  const breakoutRoster = breakoutRoom >= 0
    ? lastBreakoutRoomsRef.current[breakoutRoom] : [];
  const breakoutPeerNames = (Array.isArray(breakoutRoster)
    ? breakoutRoster : breakoutRoster?.participants || breakoutRoster?.members || breakoutRoster?.users || [])
    .map((entry) => String(entry?.name || entry?.member || entry || '').trim())
    .filter((name) => name && name !== features.member);

  // The teacher's poll is the room's poll, so there is nothing to relay and
  // nothing to keep in step. The resting text is therefore derived, not stored:
  // holding it in state let a re-render overwrite the answer just given.
  useEffect(() => { if (!pollView.open) setOutcome(''); }, [pollId, pollView.open]);

  const vote = useCallback(async (optionIndex) => {
    if (!poll || busy) return;
    setBusy(true);
    const result = await voteInClassroomPoll(parameters, classroomPollId(poll), optionIndex);
    setBusy(false);
    setOutcome(result.ok ? 'Your answer is in.' : result.error);
  }, [busy, parameters, poll]);

  const message = classEnded
    ? 'The teacher ended this class. You can close this tab.'
    : reconnecting ? 'Connection interrupted. Waiting for the classroom connection to recover; the class has not been confirmed as ended.'
    : outcome
    || (!roomReady ? 'Joining the class…'
      : poll
        ? pollView.open ? 'The teacher is asking — pick one.' : 'Question closed. Results are shown above.'
        : 'No question right now.');

  return (
    <div
      className="solution-capsule-participant__classroom-surface classroom-participant-surface"
      data-testid="classroom-participant-stage"
      data-room-protocol={classEnded ? 'ended' : reconnecting ? 'reconnecting' : roomReady ? 'ready' : 'waiting'}
      data-integration-mode={mode.id}
      data-room-presentation-kind={presentationKind}
    >
      <div className="classroom-participant-surface__heading">
        <div>
          <span className="solution-capsule-participant__surface-kicker">{mode.eyebrow}</span>
          <strong>Your classroom workspace</strong>
          <small>{mode.detail}</small>
        </div>
        <div className="classroom-participant-surface__presence">
          <span className="classroom-participant-surface__mode">{mode.label}</span>
          <span className="classroom-participant-surface__sync">{classEnded ? 'CLASS ENDED' : reconnecting ? 'RECONNECTING' : roomReady ? 'IN CLASS' : 'JOINING'}</span>
        </div>
      </div>

      {classEnded ? (
        <section className="classroom-participant-surface__ended" role="alert" aria-labelledby="classroom-ended-title">
          <span aria-hidden="true">✓</span>
          <div>
            <strong id="classroom-ended-title">Class finished</strong>
            <p>The teacher has closed the room. Your camera and microphone are off, and this invitation cannot be reused.</p>
          </div>
        </section>
      ) : (
        <>
        {/* A ballot while it is open, a result when it closes. */}
        <section
        className="classroom-participant-surface__poll"
        aria-label="Answer the teacher"
        data-poll-state={!poll ? 'none' : pollView.canVote ? 'open' : pollView.hasVoted && pollView.open ? 'answered' : 'closed'}
      >
        <header>
          <span>Question</span>
          <strong>{!poll ? 'NONE' : pollView.open ? (pollView.hasVoted ? 'ANSWERED' : 'OPEN') : 'CLOSED'}</strong>
        </header>
        <p>{poll?.question || 'The teacher has not asked anything yet.'}</p>
        <div>
          {pollView.results.map((entry, index) => {
            const mine = pollView.votedIndex === index;
            return (
              <button
                type="button"
                key={entry.option}
                className={mine ? 'is-mine' : ''}
                aria-pressed={mine}
                data-mine={mine ? 'true' : 'false'}
                disabled={!pollView.canVote || !roomReady || busy}
                onClick={() => { void vote(index); }}
              >
                <span>{entry.option}</span>
                {/* The tally appears only once answering is over. Showing a
                    running total to somebody who has not voted tells them how
                    everyone else answered, which changes how they answer. */}
                {pollView.showResults ? (
                  <>
                    <i><b style={{ width: `${entry.percentage}%` }} /></i>
                    <em>{entry.percentage}%</em>
                  </>
                ) : mine ? <em className="classroom-participant-surface__mine">Your answer</em> : null}
              </button>
            );
          })}
        </div>
        {poll ? (
          <small>
            {pollView.canVote
              ? 'Pick one.'
              : pollView.open
                ? 'Your answer is in. Results appear when the teacher closes the question.'
                : `Closed · ${pollView.totalVotes} ${pollView.totalVotes === 1 ? 'answer' : 'answers'}.`}
          </small>
        ) : null}
        </section>

        <section className="classroom-participant-surface__tools" aria-label="The shared board" data-board-status={boardStatus} data-board-access={boardAccess.role}>
        <header><span>Shared board</span><strong>{boardStatus}</strong></header>
        <p className="classroom-participant-surface__board-note">
          {whiteboardActive
            ? boardStatus === 'opening'
              ? 'The shared board is opening on the class screen.'
              : boardAccess.canEdit
                ? 'The shared board is live. You were selected to draw.'
                : 'The shared board is live in view-only mode.'
            : 'The board is away. The teacher can bring it out at any time.'}
        </p>
        </section>
        <section
          className="classroom-participant-surface__tools"
          aria-label="Your breakout group"
          data-breakout-active={breakoutActive ? 'true' : 'false'}
          data-breakout-room={breakoutRoom}
        >
          <header><span>Breakout group</span><strong>{breakoutActive ? 'IN GROUPS' : 'TOGETHER'}</strong></header>
          <p className="classroom-participant-surface__board-note">
            {breakoutActive
              ? breakoutRoom >= 0
                ? breakoutPeerNames.length
                  ? `You are in group ${breakoutRoom + 1} with ${breakoutPeerNames.join(', ')}. Their live tiles appear above.`
                  : `You are in group ${breakoutRoom + 1}. You are currently the only learner here.`
                : 'Groups are active. Your room assignment is arriving.'
              : 'Everyone is together in the main class.'}
          </p>
        </section>
        {mode.id === 'bridge' && roomReady ? (
          <section className="classroom-participant-surface__background" aria-label="Your camera background">
            <header><span>Your camera</span><strong>OPTIONAL</strong></header>
            <p>Choose a background for your live camera. The class sees it only after MediaSFU confirms the updated camera track.</p>
            <ClassroomBackgroundControl parameters={parameters} compact />
          </section>
        ) : null}
        </>
      )}

      <small className="classroom-participant-surface__status" role="status" aria-live="polite">{message}</small>
    </div>
  );
}

export function ClassroomParticipantMediaSurface({ parameters = {}, ready = false, status }) {
  if (status === 'ended') return null;
  return <ClassroomHybridParticipantMedia parameters={parameters} ready={ready} />;
}

export default function InteractiveClassroomParticipantExperience(props) {
  const mode = normalizeClassroomParticipantMode(props?.routeContext?.mode);
  return (
    <SolutionCapsuleParticipantExperience
      {...props}
      pack="interactive-classroom"
      title="Join the Interactive Classroom"
      // Learners can take part, not just watch.
      //
      // Without this the learner had no camera or microphone control at all, so
      // the teacher-side permission work — open / ask first / listen only — had
      // nothing to act on and a class could never be two-way. The controls
      // respect the room policy: they disable with a reason when the teacher
      // says listen-only, and relabel to "Ask to turn camera on" when the
      // teacher wants to approve first.
      participantMediaControls
      mediaPageLimit={CLASSROOM_ROOM_CAPACITY}
      permissionExperience={mode.id === 'headless' ? 'approval-gated' : 'default'}
      roomEndedMessage="The teacher ended this class. You can close this tab."
      eyebrow={mode.eyebrow}
      productClassName={`solution-capsule-participant--classroom solution-capsule-participant--classroom-${mode.id}`}
      mediaLabel="Instructor live media"
      mediaClassName="solution-capsule-participant__classroom-media"
      renderProductSurface={({ parameters, controls, status }) => (
        <ClassroomParticipantSurface
          parameters={parameters}
          controls={controls}
          status={status}
          integrationMode={mode.id}
        />
      )}
      renderMediaSurface={({ parameters, ready, status }) => (
        /* Every learner route is a focused custom seat, even when the teacher
           chose MediaSFU's returned room UI. The old returned-mode branch
           mounted a camera-only projection, so its room state correctly said
           "screen" while the learner kept seeing the teacher camera. Use the
           same presentation-aware resolver as the other two learner builds;
           the teacher surface remains fully SDK-managed. */
        <ClassroomParticipantMediaSurface parameters={parameters} ready={ready} status={status} />
      )}
    />
  );
}

export { ClassroomParticipantSurface, firstClassroomRunId };
