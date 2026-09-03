import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CLASSROOM_GROUPS,
  CLASSROOM_MEDIA_POLICIES,
  CLASSROOM_POLL,
  closeClassroomPoll,
  classroomPollId,
  closeClassroomWhiteboard,
  openClassroomPoll,
  openClassroomWhiteboard,
  availableClassroomGroups,
  planClassroomGroups,
  readClassroomFeatures,
  readPollResults,
  respondToClassroomRequest,
  setClassroomMediaPolicy,
  startClassroomGroups,
  stopClassroomGroups,
  voteInClassroomPoll,
} from './classroomLiveFeatures';
import './ClassroomHeadlessStudio.css';
import ClassroomWhiteboardPicker from './ClassroomWhiteboardPicker';
import ClassroomHeadlessBackground from './ClassroomHeadlessBackground';
import {
  CLASSROOM_ROOM_CAPACITY,
  CLASSROOM_WHITEBOARD_CAPACITY,
  CLASSROOM_WHITEBOARD_LEARNER_CAPACITY,
} from './classroomCapacity';

/** The SDK names the requested capability with a Font Awesome class. */
function describeRequest(icon) {
  if (icon === 'fa-microphone') return 'microphone';
  if (icon === 'fa-video') return 'camera';
  if (icon === 'fa-desktop') return 'screen';
  return 'microphone';
}

/**
 * Angle 1 — full headless. Every pixel below is ours; not one SDK component is
 * mounted. The behaviour behind them is entirely the SDK's, reached through
 * `methods/utils/headless/*`.
 *
 * The trade-off this angle is meant to show: you get complete design control,
 * and in exchange you draw the interface yourself. The whiteboard is the honest
 * edge of that — headless starts and stops the real shared session, but the
 * drawing canvas is a component, so this panel runs the session and the bridge
 * angle shows the canvas.
 */

function Result({ message, tone }) {
  if (!message) return null;
  return <p className={`headless-studio__result is-${tone}`}>{message}</p>;
}

export default function ClassroomHeadlessStudio({ parameters, onFeatureMessage, onFeatureEvent, revision = 0, live = true, showBreakoutControls = false }) {
  // `parameters` is the same object across publications, and the values inside
  // it are refreshed rather than replaced — so the revision counter is what
  // tells this memo to look again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const features = useMemo(() => readClassroomFeatures(parameters), [parameters, revision]);
  const [busy, setBusy] = useState('');
  const [results, setResults] = useState({});
  const [pollDraft, setPollDraft] = useState(() => ({
    question: CLASSROOM_POLL.question,
    options: [...CLASSROOM_POLL.options],
  }));
  const [groupCount, setGroupCount] = useState(2);
  // These are accepted teacher actions, not guesses from an intermediate SDK
  // snapshot. Keep them authoritative until the teacher performs the inverse
  // action or the room ends; otherwise a ref publication that briefly omits a
  // flag makes the controls flash between Running/Off or In groups/Together.
  const [acceptedLifecycle, setAcceptedLifecycle] = useState({ whiteboard: null, breakout: null });

  const run = useCallback(async (key, action, successMessage = '', successEvent = '') => {
    setBusy(key);
    const outcome = await action();
    if (outcome.ok && successEvent) {
      if (successEvent === 'whiteboard-open' || successEvent === 'whiteboard-close') {
        setAcceptedLifecycle((current) => ({
          ...current,
          whiteboard: successEvent === 'whiteboard-open',
        }));
      }
      if (successEvent === 'breakout-open' || successEvent === 'breakout-close') {
        setAcceptedLifecycle((current) => ({
          ...current,
          breakout: successEvent === 'breakout-open',
        }));
      }
      if (typeof onFeatureEvent === 'function') {
        await Promise.resolve(onFeatureEvent(successEvent, {}));
      }
    }
    setBusy('');
    setResults((current) => ({
      ...current,
      [key]: { message: outcome.ok ? successMessage : outcome.error, tone: outcome.ok ? 'ok' : 'blocked' },
    }));
    if (!outcome.ok && typeof onFeatureMessage === 'function') onFeatureMessage(outcome.error);
    return outcome;
  }, [onFeatureEvent, onFeatureMessage]);

  // Includes the poll just closed, so the teacher can read the result they
  // asked for. `features.poll` empties the instant a question ends, which left
  // the person running the class with no breakdown at the one moment it matters.
  const poll = features.displayPoll || features.poll;
  const pollResults = readPollResults(poll);
  const pollVoteCount = pollResults.reduce((sum, entry) => sum + entry.votes, 0);
  const pollClosed = Boolean(poll) && !features.poll;
  const configuredGroups = CLASSROOM_GROUPS.slice(0, groupCount);
  const groupPlan = planClassroomGroups(parameters, configuredGroups);
  const whiteboardActive = acceptedLifecycle.whiteboard ?? features.whiteboard.active;
  const breakoutActive = acceptedLifecycle.breakout ?? features.breakout.active;
  const stableGroupPlanRef = useRef(groupPlan);
  if (!breakoutActive && groupPlan.some((group) => group.length > 0)) {
    stableGroupPlanRef.current = groupPlan;
  }
  const visibleGroupPlan = breakoutActive && stableGroupPlanRef.current.some((group) => group.length > 0)
    ? stableGroupPlanRef.current : groupPlan;
  /*
   * A live class does not flicker back to "not started".
   *
   * `features.ready` is re-derived from the source-parameter bag on every tick,
   * and that bag is a snapshot of refs the SDK reassigns — so one publication
   * missing `validated` disabled every teaching control mid-class and put the
   * "start the class above" banner back on screen. Readiness is therefore
   * latched for the duration of the session and cleared when the class ends.
   */
  const [everReady, setEverReady] = useState(false);
  useEffect(() => {
    if (!live) {
      setEverReady(false);
      setAcceptedLifecycle({ whiteboard: null, breakout: null });
      return;
    }
    if (features.ready) setEverReady(true);
  }, [live, features.ready]);
  const roomReady = Boolean(live) && (features.ready || everReady);
  const disabled = !roomReady;
  // You cannot split a class that has nobody in it. The action refused
  // correctly, but the button looked ready — which is the same lie as a dummy
  // control. The same applies to the board: it is shared with the class, and an
  // empty class has nobody to share it with.
  const learnersPresent = visibleGroupPlan.reduce((total, group) => total + group.length, 0);
  const noLearners = learnersPresent === 0;
  // The class can only be split into as many groups as there are people.
  const usableGroups = breakoutActive
    ? visibleGroupPlan.filter((group) => group.length > 0).length
    : availableClassroomGroups(parameters, configuredGroups);
  const policyLabel = (CLASSROOM_MEDIA_POLICIES
    .find((option) => option.id === features.policy.video) || CLASSROOM_MEDIA_POLICIES[0]).label;

  return (
    <div className="headless-studio" data-testid="classroom-headless-studio" data-room-ready={String(roomReady)}>
      <header className="headless-studio__intro">
        <div>
          <p>Tab 1 · you draw the screen</p>
          <h3>Everything below was drawn by this page</h3>
        </div>
        <span><b>0</b> MediaSFU components on screen</span>
      </header>

      {disabled ? (
        <p className="headless-studio__gate" data-testid="classroom-headless-gate">
          Start the class above to switch these on. They act on a real room, so there is nothing
          for them to do until one is running.
        </p>
      ) : null}

      <div className="headless-studio__grid">
        {/* Build-it-yourself stays genuinely headless: it owns the controls and
            calls the SDK helpers directly. Bridge mode mounts the SDK modal in
            ClassroomBridgePanels, so it never belongs in this subtree. */}
        <ClassroomHeadlessBackground parameters={parameters} ready={roomReady} />
        <section className="headless-studio__panel" aria-labelledby="headless-poll-title">
          <header>
            <div>
              <p>Ask the class</p>
              <h4 id="headless-poll-title">Poll</h4>
            </div>
            <span className={poll && !pollClosed ? 'is-live' : ''}>{poll && !pollClosed ? 'Open' : 'Closed'}</span>
          </header>

          {poll ? <strong>{poll.question}</strong> : null}

          {poll && pollClosed ? (
            <p className="headless-studio__poll-closed" data-testid="classroom-poll-closed">
              Question closed · {pollVoteCount} {pollVoteCount === 1 ? 'answer' : 'answers'}. The class can see the breakdown now.
            </p>
          ) : null}
          {poll ? (
            <ul className={`headless-studio__options${pollClosed ? ' is-results' : ''}`}>
              {pollResults.map((entry, index) => (
                <li key={entry.option}>
                  <button
                    type="button"
                    /* A closed question is a result, not a ballot. Leaving these
                       clickable invited a vote the room would refuse. */
                    disabled={busy === 'vote' || pollClosed}
                    onClick={() => run('vote', () => voteInClassroomPoll(parameters, classroomPollId(poll), index))}
                  >
                    <span>{entry.option}</span>
                    <i><b style={{ width: `${entry.percentage}%` }} /></i>
                    <em>{entry.percentage}%</em>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {!poll || pollClosed ? (
            <fieldset className="headless-studio__poll-editor" disabled={busy === 'poll'}>
              <legend>{pollClosed ? 'Next question' : 'Your question'}</legend>
              <label>
                <span>Question</span>
                <input
                  type="text"
                  value={pollDraft.question}
                  maxLength={120}
                  onChange={(event) => setPollDraft((current) => ({ ...current, question: event.target.value }))}
                />
              </label>
              <div>
                {pollDraft.options.map((option, index) => (
                  <label key={`poll-option-${index + 1}`}>
                    <span>Answer {index + 1}</span>
                    <input
                      type="text"
                      value={option}
                      maxLength={72}
                      onChange={(event) => setPollDraft((current) => ({
                        ...current,
                        options: current.options.map((value, optionIndex) => (
                          optionIndex === index ? event.target.value : value
                        )),
                      }))}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}

          <div className="headless-studio__actions">
            {poll && !pollClosed ? (
              <button
                type="button"
                disabled={disabled || busy === 'poll'}
                onClick={() => run('poll', () => closeClassroomPoll(parameters, classroomPollId(poll)), '', 'poll-close')}
              >Close the poll</button>
            ) : (
              <button
                type="button"
                disabled={disabled || busy === 'poll'}
                onClick={() => run('poll', () => openClassroomPoll(parameters, pollDraft), '', 'poll-open')}
              >{pollClosed ? 'Open another poll' : 'Open the poll'}</button>
            )}
          </div>
          <Result {...(results.poll || {})} />
          <Result {...(results.vote || {})} />
          <small>{features.polls.length} {features.polls.length === 1 ? 'poll' : 'polls'} in this class so far.</small>
        </section>

        <section className="headless-studio__panel" aria-labelledby="headless-board-title">
          <header>
            <div>
              <p>Shared drawing</p>
              <h4 id="headless-board-title">Whiteboard</h4>
            </div>
            <span className={whiteboardActive ? 'is-live' : ''}>
              {whiteboardActive ? 'Running' : 'Off'}
            </span>
          </header>

          <p className="headless-studio__copy">
            The class holds {CLASSROOM_ROOM_CAPACITY} people. The board holds {CLASSROOM_WHITEBOARD_CAPACITY}: you plus up to {CLASSROOM_WHITEBOARD_LEARNER_CAPACITY} learner you choose each time.
          </p>

          {/* The honest edge of this angle, and it has to be said here rather
              than left as a running board the teacher cannot see. Headless
              gives you the session — start, stop, who may draw. The drawing
              surface is a component, so it is the one thing angle 1 does not
              put on screen. */}
          {whiteboardActive ? (
            <p className="headless-studio__result is-blocked" data-testid="classroom-board-note">
              The class can see the board now. The canvas itself is a MediaSFU component, so it is
              not drawn on this tab — “Split it between you” shows it, and end the class first to switch.
            </p>
          ) : null}

          <dl className="headless-studio__facts">
            <div><dt>People who can draw</dt><dd>{whiteboardActive ? features.whiteboard.users.length + 1 : 0}</dd></div>
            <div><dt>Most it allows</dt><dd>{features.whiteboard.limit || '—'}</dd></div>
          </dl>

          <div className="headless-studio__actions">
            {whiteboardActive ? (
              <button
                type="button"
                disabled={disabled || busy === 'board'}
                onClick={() => run('board', () => closeClassroomWhiteboard(parameters), '', 'whiteboard-close')}
              >Put the board away</button>
            ) : (
              <ClassroomWhiteboardPicker
                parameters={parameters}
                disabled={disabled}
                busy={busy === 'board'}
                onConfirm={(names) => run('board', () => openClassroomWhiteboard(parameters, names), '', 'whiteboard-open')}
              />
            )}
          </div>
          <Result {...(results.board || {})} />
        </section>

        {showBreakoutControls ? <section className="headless-studio__panel" aria-labelledby="headless-groups-title">
          <header>
            <div>
              <p>Split the class</p>
              <h4 id="headless-groups-title">Groups</h4>
            </div>
            <span className={breakoutActive ? 'is-live' : ''}>
              {breakoutActive ? 'In groups' : 'Together'}
            </span>
          </header>

          {!breakoutActive ? (
            <fieldset className="headless-studio__group-count" disabled={busy === 'groups'}>
              <legend>Number of breakout rooms</legend>
              {[2, 3].map((count) => (
                <button
                  key={count}
                  type="button"
                  className={groupCount === count ? 'is-chosen' : ''}
                  aria-pressed={groupCount === count}
                  onClick={() => setGroupCount(count)}
                >{count} rooms</button>
              ))}
            </fieldset>
          ) : null}

          <ul className="headless-studio__groups">
            {configuredGroups.map((group, index) => (
              <li key={group.id} data-usable={index < usableGroups ? 'true' : 'false'}>
                <i />
                <strong>{group.id} · {group.title}</strong>
                <small>
                  {visibleGroupPlan[index]?.length
                    ? visibleGroupPlan[index].map((entry) => entry.name).join(', ')
                    : index < usableGroups ? 'nobody yet' : 'needs another learner'}
                </small>
              </li>
            ))}
          </ul>

          <div className="headless-studio__actions">
            {breakoutActive ? (
              <button
                type="button"
                disabled={disabled || busy === 'groups'}
                onClick={() => run('groups', () => stopClassroomGroups(parameters), '', 'breakout-close')}
              >Bring everyone back</button>
            ) : (
              <button
                type="button"
                disabled={disabled || noLearners || busy === 'groups'}
                title={noLearners ? 'Nobody has joined yet.' : undefined}
                onClick={() => run('groups', () => startClassroomGroups(parameters, configuredGroups), '', 'breakout-open')}
              >Send them to groups</button>
            )}
          </div>
          <Result {...(results.groups || {})} />
          {!disabled && noLearners ? (
            <small>Share the learner link and people appear here as they join.</small>
          ) : null}
          {!disabled && !noLearners && usableGroups < configuredGroups.length ? (
            <small>
              {`${usableGroups} ${usableGroups === 1 ? 'group' : 'groups'} for now — a class splits into as many groups as it has people.`}
            </small>
          ) : null}
        </section> : null}


        <section className="headless-studio__panel" aria-labelledby="headless-permissions-title">
          <header>
            <div>
              <p>Who can speak</p>
              <h4 id="headless-permissions-title">Learner cameras and microphones</h4>
            </div>
            <span className={features.approvals.requests.length ? 'is-live' : ''}>
              {features.approvals.requests.length
                ? `${features.approvals.requests.length} waiting`
                : policyLabel}
            </span>
          </header>

          <p className="headless-studio__copy">
            Learners can join in by default. Change that here and it applies to everybody
            in the class, straight away.
          </p>

          <div className="headless-studio__policies" role="group" aria-label="What learners can do">
            {CLASSROOM_MEDIA_POLICIES.map((option) => (
              <button
                key={option.id}
                type="button"
                className={features.policy.video === option.id ? 'is-chosen' : ''}
                aria-pressed={features.policy.video === option.id}
                disabled={disabled || busy === 'policy'}
                onClick={() => run('policy', () => setClassroomMediaPolicy(parameters, option.id))}
              >
                <strong>{option.label}</strong>
                <small>{option.detail}</small>
              </button>
            ))}
          </div>

          {features.approvals.requests.length ? (
            <ul className="headless-studio__requests" data-testid="classroom-requests">
              {features.approvals.requests.map((request) => (
                <li key={request.id}>
                  <span>
                    <strong>{request.name}</strong>
                    {` wants to turn their ${describeRequest(request.icon)} on`}
                  </span>
                  <span className="headless-studio__request-actions">
                    <button
                      type="button"
                      disabled={busy === 'policy'}
                      onClick={() => run('policy', () => respondToClassroomRequest(parameters, request.id, true), `${request.name}'s request was approved.`)}
                    >Allow</button>
                    <button
                      type="button"
                      className="is-quiet"
                      disabled={busy === 'policy'}
                      onClick={() => run('policy', () => respondToClassroomRequest(parameters, request.id, false), `${request.name}'s request was declined.`)}
                    >Not now</button>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <small className="headless-studio__note">
              {features.policy.video === 'approval'
                ? 'No requests yet. Learners ask from their camera or microphone control.'
                : 'Learners control their own camera and microphone.'}
            </small>
          )}
          <Result {...(results.policy || {})} />
        </section>

      </div>
    </div>
  );
}
