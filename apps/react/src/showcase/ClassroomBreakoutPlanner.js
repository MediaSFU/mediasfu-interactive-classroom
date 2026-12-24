import React, { useCallback, useRef, useState } from 'react';
import { getCurrentParams, ModernBreakoutRoomsModal } from 'mediasfu-reactjs';
import { isSigningAvatar } from './classroomLiveFeatures';

/** Open the SDK editor with today's roster, not the empty room-start snapshot. */
export default function ClassroomBreakoutPlanner({ parameters }) {
  const parametersRef = useRef(parameters);
  parametersRef.current = parameters;
  const [editor, setEditor] = useState(null);
  const [feedback, setFeedback] = useState('');
  const [saved, setSaved] = useState(Boolean(parameters?.canStartBreakout));
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const sequence = useRef(0);
  const names = (parameters?.participants || [])
    .filter((p) => p.name && p.name !== parameters.member && !isSigningAvatar(p) && String(p.islevel) !== '2')
    .map((p) => p.name).sort();
  const rosterKey = JSON.stringify(names);
  const showAlert = useCallback((payload) => {
    const message = typeof payload === 'string' ? payload : payload?.message;
    if (message) setFeedback(String(message));
    const upstream = parametersRef.current?.showAlert;
    if (typeof upstream === 'function') upstream(payload);
  }, []);
  const updateCanStartBreakout = useCallback((value) => {
    const next = Boolean(value);
    savedRef.current = next;
    setSaved(next);
    parametersRef.current?.updateCanStartBreakout?.(next);
  }, []);
  const readParameters = useCallback(() => {
    const published = parametersRef.current || {};
    let current = published;
    try { current = getCurrentParams({ parameters: published }) || published; } catch (_) { /* keep the publication */ }
    return {
      ...published, ...current,
      // Use the same stabilized roster shown above this planner, including in
      // the SDK's event-time reads. Do not let its getter bypass that boundary.
      participants: published.participants || [],
      participantsAll: published.participantsAll || [],
      canStartBreakout: savedRef.current,
      updateCanStartBreakout,
      showAlert,
    };
  }, [showAlert, updateCanStartBreakout]);
  const open = () => {
    let current = parametersRef.current || {};
    try { current = getCurrentParams({ parameters: current }) || current; } catch (_) { /* keep publication */ }
    const nextSaved = Boolean(current.canStartBreakout);
    savedRef.current = nextSaved;
    setSaved(nextSaved);
    setFeedback('');
    setEditor({ key: ++sequence.current, rosterKey });
  };

  return (
    <div className="classroom-breakout-planner">
      <p className="bridge-panel__note">Open the planner, use shuffle to distribute learners or the pencil to assign them, then Save and Start.</p>
      {!editor ? (
        <button type="button" className="bridge-panel__defer" disabled={!names.length} onClick={open}>
          {names.length ? 'Arrange breakout groups' : 'Waiting for learners'}
        </button>
      ) : (
        <>
          {editor.rosterKey !== rosterKey ? (
            <div className="bridge-panel__refusal" role="status">
              <p>The learner list has changed. Refresh to use the current list and the last saved plan. Unsaved assignments will be discarded.</p>
              <button type="button" className="bridge-panel__button" onClick={open}>Refresh learners from saved plan</button>
            </div>
          ) : null}
          {!saved ? (
            <div className="bridge-panel__refusal classroom-breakout-planner__save-first" aria-live="polite">
              <strong>Save before you start</strong>
              <span>Review the room assignments, select Save, then Start becomes available.</span>
            </div>
          ) : null}
          {feedback ? <p className="bridge-panel__refusal" role="status">{feedback}</p> : null}
          <div className="classroom-breakout-planner__editor">
            <ModernBreakoutRoomsModal
              key={editor.key}
              isVisible
              onBreakoutRoomsClose={() => setEditor(null)}
              parameters={{ ...parameters, canStartBreakout: saved, updateCanStartBreakout, showAlert, getCurrentParams: readParameters, getUpdatedAllParams: readParameters }}
              renderMode="inline"
              isDarkMode
            />
          </div>
        </>
      )}
    </div>
  );
}
