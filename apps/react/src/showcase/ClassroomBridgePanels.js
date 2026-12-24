import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ModernPollModal,
  Whiteboard,
  getCurrentParams,
  handleCreatePoll,
  handleEndPoll,
  handleVotePoll,
} from 'mediasfu-reactjs';
import ClassroomRecordingBridge from './ClassroomRecordingBridge';
import ClassroomBreakoutPlanner from './ClassroomBreakoutPlanner';
import {
  closeClassroomWhiteboard,
  openClassroomWhiteboard,
  readClassroomFeatures,
  stopClassroomGroups,
  isSigningAvatar,
} from './classroomLiveFeatures';
import { inlineContentProps } from './sdkInlinePanel';
import { CLASSROOM_WHITEBOARD_CAPACITY } from './classroomCapacity';
import ClassroomWhiteboardPicker from './ClassroomWhiteboardPicker';
import ClassroomBackgroundControl from './ClassroomBackgroundControl';
import './ClassroomBridgePanels.css';

export { waitForClassroomBackgroundCommit } from './ClassroomBackgroundControl';

/**
 * Angle 3 — the bridge. This page still drives the room headlessly, and then
 * imports MediaSFU's own components for the parts where writing our own would
 * be rebuilding theirs: the drawing canvas, the poll builder, the group
 * planner, the background picker, the recording panel.
 *
 * Each one is the real component, given the live room parameters, dropped into
 * this layout and restyled through the `*Props` hooks it publishes. What they
 * do is the SDK's. What they look like is ours.
 *
 * **The `Modern*` components, deliberately.** They implement `renderMode`, so
 * `inline` genuinely places them in the page; the legacy components of the same
 * name declare the prop and ignore it. `Whiteboard` has no Modern counterpart
 * and needs none — it is a canvas, not a modal. See `sdkInlinePanel.js`.
 *
 * The classroom is where this matters most: it is the feature-densest surface,
 * and these five are exactly the features that are expensive to rebuild and
 * cheap to import.
 */

/**
 * These components read their parameter bag with no defaults of their own:
 * `BreakoutRoomsModal` calls `participants.filter(...)` straight out, so a bag
 * without that key throws during render and takes the whole page with it. A
 * live room publishes all of it — but the SDK publishes *partial* bags during
 * participant and media transitions, and one of those landing mid-render is a
 * white screen, not a missing panel.
 *
 * So everything an imported component indexes into is guaranteed here. This is
 * cheap, and it is the difference between "a panel looks empty for a moment"
 * and "the classroom disappeared".
 */
const REQUIRED_LISTS = Object.freeze([
  'participants', 'participantsAll', 'breakoutRooms', 'whiteboardUsers',
  'shapes', 'redoStack', 'undoStack', 'polls', 'messages',
]);

const REQUIRED_VALUES = Object.freeze({
  islevel: '1',
  roomName: '',
  member: '',
  itemPageLimit: CLASSROOM_WHITEBOARD_CAPACITY,
  meetingDisplayType: 'media',
  prevMeetingDisplayType: 'media',
  recordingMediaOptions: 'video',
  targetResolution: 'hd',
  frameRate: 30,
  currentRoomIndex: null,
  canStartBreakout: false,
  breakOutRoomStarted: false,
  breakOutRoomEnded: false,
  isBreakoutRoomsModalVisible: true,
  shareScreenStarted: false,
  shared: false,
  whiteboardStarted: false,
  whiteboardEnded: false,
  videoAlreadyOn: false,
  audioOnlyRoom: false,
  recordStarted: false,
  recordResumed: false,
  recordPaused: false,
  recordStopped: false,
});

export function bridgeSafeParameters(parameters, showAlert) {
  const source = parameters && typeof parameters === 'object' ? parameters : {};
  const safe = { ...source, showAlert };
  REQUIRED_LISTS.forEach((key) => { if (!Array.isArray(safe[key])) safe[key] = []; });
  Object.entries(REQUIRED_VALUES).forEach(([key, value]) => {
    if (safe[key] === undefined || safe[key] === null) safe[key] = value;
  });
  // Passing the room's own version would be wrong in the other direction: these
  // components call it from async handlers precisely to get *fresh* values, so
  // it is only stubbed when the room has not supplied one.
  if (typeof safe.getUpdatedAllParams !== 'function') safe.getUpdatedAllParams = () => safe;
  return safe;
}

/**
 * Every panel opens on the same footing, so the page reads as one thing.
 *
 * `deferLabel` keeps a component unmounted until a reader asks for it. That is
 * not tidiness: `BackgroundModal` starts downloading a MediaPipe segmentation
 * model in an effect on mount, and reaches for the camera. Mounting it because
 * somebody clicked a tab would spend a reader's bandwidth and privacy on a
 * feature they have not asked to try.
 */
function BridgePanel({ id, kicker, title, note, badge, gated, deferLabel, children }) {
  const [opened, setOpened] = useState(false);
  const waiting = Boolean(deferLabel) && !opened;
  const content = typeof children === 'function'
    ? children({ close: () => setOpened(false) })
    : children;
  return (
    <section className="bridge-panel" aria-labelledby={`bridge-${id}-title`} data-testid={`bridge-panel-${id}`}>
      <header>
        <div>
          <p>{kicker}</p>
          <h4 id={`bridge-${id}-title`}>{title}</h4>
        </div>
        {badge ? <span>{badge}</span> : null}
      </header>
      {note ? <p className="bridge-panel__note">{note}</p> : null}
      {gated ? <p className="bridge-panel__gate">{gated}</p> : null}
      {!gated && waiting ? (
        <button type="button" className="bridge-panel__defer" onClick={() => setOpened(true)}>
          {deferLabel}
        </button>
      ) : null}
      {!gated && !waiting ? content : null}
    </section>
  );
}

/** The imported SDK panels and the classroom rail must see one live roster. */
export function liveBridgeParameters(parameters, showAlert) {
  let current = parameters || {};
  try { current = getCurrentParams({ parameters }) || current; } catch (_) { /* use the published snapshot */ }
  const participantLists = [current.participants, current.participantsAll]
    .filter(Array.isArray);
  // Transitional SDK publications can briefly clear one list before updating
  // the other. The room roster never shrinks merely because that snapshot is
  // incomplete, so prefer the more complete live list.
  const roster = participantLists.reduce(
    (best, candidate) => candidate.length > best.length ? candidate : best,
    [],
  );
  const safe = bridgeSafeParameters({ ...current, participants: roster, participantsAll: roster }, showAlert);
  safe.getUpdatedAllParams = () => liveBridgeParameters(parameters, showAlert);
  return safe;
}

/** The whiteboard canvas is sized in pixels, so it has to be measured. */
function useMeasuredWidth(fallback = 520) {
  const ref = useRef(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.max(280, Math.round(entry.contentRect.width));
      setWidth((current) => (Math.abs(current - next) < 8 ? current : next));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

export default function ClassroomBridgePanels({ parameters, onFeatureMessage, revision = 0, sessionLive = true, promotedPresentationKind = 'none' }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const features = useMemo(() => readClassroomFeatures(parameters), [parameters, revision]);
  const [boardRef, boardWidth] = useMeasuredWidth();
  const [boardBusy, setBoardBusy] = useState(false);
  const [boardMessage, setBoardMessage] = useState('');
  const [breakoutBusy, setBreakoutBusy] = useState(false);
  const [breakoutMessage, setBreakoutMessage] = useState('');
  /*
   * Latched for the same reason as the headless studio: `features.ready` is
   * re-derived from a bag of refs the SDK reassigns, and a single publication
   * missing `validated` unmounted the live components mid-class and put the
   * "start the class" gate back in their place.
   */
  const [everReady, setEverReady] = useState(false);
  useEffect(() => {
    if (!sessionLive) { setEverReady(false); return; }
    if (features.ready) setEverReady(true);
  }, [sessionLive, features.ready]);
  const roomReady = Boolean(sessionLive) && (features.ready || everReady);
  const live = roomReady ? parameters : null;

  const notify = useCallback((message) => {
    if (message && typeof onFeatureMessage === 'function') onFeatureMessage(message);
  }, [onFeatureMessage]);

  // The SDK signals every refusal through `showAlert`. On a headless surface it
  // is unwired by default, which is why an SDK "no" used to be invisible here.
  const showAlert = useCallback(({ message } = {}) => notify(message), [notify]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const safeParameters = useMemo(() => liveBridgeParameters(parameters, showAlert), [parameters, showAlert, revision]);
  const currentBreakoutRosterKey = safeParameters.participants
    .map((participant) => `${participant?.name || ''}:${participant?.islevel || ''}`)
    .sort()
    .join('|');
  const breakoutRosterCacheRef = useRef(new Map());
  const stableBreakoutParticipants = useMemo(() => {
    const cache = breakoutRosterCacheRef.current;
    if (!roomReady) {
      cache.clear();
      return [];
    }

    const observed = new Set();
    safeParameters.participants.forEach((participant) => {
      const name = String(participant?.name || '').trim();
      if (!name) return;
      const key = name.toLocaleLowerCase();
      observed.add(key);
      cache.set(key, { participant, misses: 0 });
    });

    // MediaSFU republishes the roster while it moves consumers between
    // breakout pages. A member can disappear from one or two snapshots even
    // though their socket and stream are still live. Keep that seat across the
    // transition; accept a real departure after three consecutive room reads.
    if (safeParameters.participants.length > 0) {
      cache.forEach((entry, key) => {
        if (observed.has(key)) return;
        const misses = entry.misses + 1;
        if (misses >= 3) cache.delete(key);
        else cache.set(key, { ...entry, misses });
      });
    }
    return Array.from(cache.values(), ({ participant }) => participant);
  // `revision` is an actual room read. Counting arbitrary React renders as
  // roster misses would make an unrelated button press evict a learner.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomReady, currentBreakoutRosterKey, revision]);
  const breakoutLearners = stableBreakoutParticipants.filter((participant, index, roster) => {
    const name = String(participant?.name || '').trim();
    if (!name || name === String(safeParameters.member || '').trim() || isSigningAvatar(name) || String(participant?.islevel || '') === '2') return false;
    return roster.findIndex((candidate) => String(candidate?.name || '').trim() === name) === index;
  });
  const breakoutParameters = useMemo(() => ({
    ...safeParameters,
    participants: stableBreakoutParticipants,
    participantsAll: stableBreakoutParticipants,
  }), [safeParameters, stableBreakoutParticipants]);

  const gate = 'Start the class above and this MediaSFU component appears, wired to the real room.';

  return (
    <div className="bridge-panels" data-testid="classroom-bridge-panels" data-room-ready={String(roomReady)}>
      <header className="bridge-panels__intro">
        <div>
          <p>Tab 3 · split between you</p>
          <h3>Your layout, holding MediaSFU’s panels</h3>
        </div>
        <span><b>5</b> MediaSFU components on screen</span>
      </header>

      <div className="bridge-panels__grid">
        <BridgePanel
          id="whiteboard"
          kicker="MediaSFU · Whiteboard"
          title="The shared board"
          badge={features.whiteboard.active ? 'Running' : 'Off'}
          note="Choose who can draw, then open the same synchronized board for everyone in the class."
          gated={live ? '' : gate}
        >
          {features.whiteboard.active ? (
            <p className="bridge-panel__idle" data-testid="bridge-promoted-whiteboard-note">
              The shared board is live in the teaching stage above. Use the control below when you are ready to put it away.
            </p>
          ) : <div className="bridge-panel__board" ref={boardRef}>
            {features.whiteboard.active ? (
              <Whiteboard
                customWidth={boardWidth}
                customHeight={Math.round(boardWidth * 0.56)}
                parameters={safeParameters}
                showAspect
                isDarkModeValue
              />
            ) : (
              <p className="bridge-panel__idle">
                The board is away. Bring it out and the real drawing surface appears here,
                shared with everyone in the class.
              </p>
            )}
          </div>}

          {/* The board needs its own control on this tab.
            *
            * It used to have none: the only "bring out the board" button lives in
            * the headless studio, which this tab replaces rather than sits beside.
            * So the panel invited the reader to use teaching controls that were
            * not on screen, and the board could never be started here at all —
            * pressing nothing, seeing nothing, and concluding the board is broken.
            */}
          <div className="bridge-panel__actions">
            {features.whiteboard.active ? (
              <button type="button" disabled={!live || boardBusy} onClick={async () => {
                setBoardBusy(true);
                const outcome = await closeClassroomWhiteboard(parameters);
                setBoardBusy(false);
                setBoardMessage(outcome?.ok === false ? outcome.error : '');
              }}>Put the board away</button>
            ) : (
              <ClassroomWhiteboardPicker
                parameters={parameters}
                disabled={!live}
                busy={boardBusy}
                onConfirm={async (names) => {
                  setBoardBusy(true);
                  const outcome = await openClassroomWhiteboard(parameters, names);
                  setBoardBusy(false);
                  setBoardMessage(outcome?.ok === false ? outcome.error : '');
                  return outcome;
                }}
              />
            )}
          </div>
          {boardMessage ? <p className="bridge-panel__refusal" role="status">{boardMessage}</p> : null}
        </BridgePanel>

        <BridgePanel
          id="poll"
          kicker="MediaSFU · PollModal"
          title="Ask the class"
          badge={features.poll ? 'Open' : 'Closed'}
          note="Ask a question, collect one answer from each learner and review the result together."
          gated={live ? '' : gate}
        >
          {live ? (
            <ModernPollModal
              isPollModalVisible
              onClose={() => {}}
              updateIsPollModalVisible={() => {}}
              member={features.member}
              islevel={String(safeParameters.islevel)}
              polls={safeParameters.polls}
              poll={features.poll}
              socket={safeParameters.socket}
              roomName={safeParameters.roomName}
              showAlert={showAlert}
              handleCreatePoll={handleCreatePoll}
              handleEndPoll={handleEndPoll}
              handleVotePoll={handleVotePoll}
              renderMode="inline"
              isDarkMode
              renderHeader={() => null}
              contentProps={inlineContentProps('bridge-panel__content')}
              bodyProps={{ className: 'bridge-panel__body' }}
              sectionsWrapperProps={{ className: 'bridge-panel__sections' }}
              previousPollsWrapperProps={{ className: 'bridge-panel__block' }}
              createPollWrapperProps={{ className: 'bridge-panel__block' }}
              activePollWrapperProps={{ className: 'bridge-panel__block' }}
              pollQuestionInputProps={{ className: 'bridge-panel__input' }}
              pollTypeSelectProps={{ className: 'bridge-panel__input' }}
              pollOptionInputProps={{ className: 'bridge-panel__input' }}
              submitPollButtonProps={{ className: 'bridge-panel__button is-primary' }}
              voteButtonProps={{ className: 'bridge-panel__button' }}
              endPollButtonProps={{ className: 'bridge-panel__button is-quiet' }}
            />
          ) : null}
        </BridgePanel>

        <BridgePanel
          id="breakout"
          kicker="MediaSFU · BreakoutRoomsModal"
          title="Split the class"
          badge={features.breakout.active ? 'In groups' : 'Together'}
          note="Choose the groups, place each learner, then bring the whole class back when you are ready."
          gated={live ? '' : gate}
        >
          {live && !features.poll && features.displayPoll ? (
            <p className="bridge-panel__idle" role="status">
              Question closed. Open History below to review the results. Learners can no longer answer.
            </p>
          ) : null}
          {live ? (
            <>
              <div className="bridge-panel__live-roster" data-testid="bridge-breakout-live-roster">
                <span>Available learners</span>
                {breakoutLearners.length ? <ul>{breakoutLearners.map((participant) => (
                  <li key={participant.id || participant.name}>{participant.name}</li>
                ))}</ul> : <small>Learners appear here as they join.</small>}
              </div>
              <ClassroomBreakoutPlanner parameters={breakoutParameters} />
              {features.breakout.active ? (
                <div className="bridge-panel__actions">
                  <button type="button" className="bridge-panel__button is-quiet" disabled={breakoutBusy} onClick={async () => {
                    setBreakoutBusy(true);
                    const outcome = await stopClassroomGroups(parameters);
                    setBreakoutBusy(false);
                    setBreakoutMessage(outcome?.ok === false ? outcome.error : '');
                  }}>
                    {breakoutBusy ? 'Bringing everyone back…' : 'Bring everyone back'}
                  </button>
                </div>
              ) : null}
              {breakoutMessage ? <p className="bridge-panel__refusal" role="status">{breakoutMessage}</p> : null}
            </>
          ) : null}
        </BridgePanel>

        <BridgePanel
          id="background"
          kicker="MediaSFU · BackgroundModal"
          title="Behind the teacher"
          badge={features.background.active ? 'Selected' : 'Off'}
          note="Preview a background on your camera, then apply it to your live camera. The person-segmentation model and camera load only when you open the picker."
          gated={live ? '' : gate}
        >
          {live ? (
            <ClassroomBackgroundControl
              parameters={parameters}
              safeParameters={safeParameters}
              onMessage={notify}
              triggerLabel="Open the background picker"
            />
          ) : null}
        </BridgePanel>
      </div>

      <ClassroomRecordingBridge sourceParameters={parameters} />
    </div>
  );
}
