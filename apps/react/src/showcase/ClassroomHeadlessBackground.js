import React, { useEffect, useRef, useState } from 'react';
import { clearVirtualBackground, getCurrentParams, getVirtualBackgroundState } from 'mediasfu-reactjs';
import { applyClassroomBackground, CLASSROOM_BACKGROUNDS, clearClassroomBackground } from './classroomLiveFeatures';

/** App-owned controls; the SDK owns segmentation, publishing and cleanup. */
export default function ClassroomHeadlessBackground({ parameters, ready }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const owned = useRef(false);
  const latest = useRef(parameters);
  latest.current = parameters;
  const mounted = useRef(true);
  const room = getCurrentParams({ parameters }) || parameters || {};
  const cameraOn = room.videoAlreadyOn === true;
  const background = getVirtualBackgroundState({ parameters: room });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (owned.current) void clearVirtualBackground({ parameters: latest.current });
    };
  }, []);

  const change = async (choice) => {
    if (busy) return;
    setBusy(true);
    setMessage(choice ? 'Applying your background…' : 'Restoring your camera…');
    try {
      const result = await (choice
        ? applyClassroomBackground(latest.current, choice)
        : clearClassroomBackground(latest.current));
      if (result.ok) owned.current = Boolean(choice);
      if (!mounted.current) {
        if (result.ok && choice) await clearVirtualBackground({ parameters: latest.current });
        return;
      }
      setMessage(result.ok
        ? choice ? `${choice.label} applied. Your self-view and outgoing video use the background.` : 'Your camera is showing without a background.'
        : result.error || 'The background could not be changed.');
    } catch (error) {
      if (mounted.current) setMessage(error?.message || 'The background could not be changed.');
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  return <section className="headless-studio__panel" aria-labelledby="headless-background-title">
    <header><div><p>Your camera</p><h4 id="headless-background-title">Virtual background</h4></div>
      <span className={background.active ? 'is-live' : ''}>{background.active ? 'On' : 'Off'}</span></header>
    <p className="headless-studio__copy">Choose a background for your camera. These controls use MediaSFU’s headless media helpers; no SDK modal is opened.</p>
    {!cameraOn ? <p className="headless-studio__note">Turn your camera on first to apply a background.</p> : null}
    <fieldset className="headless-studio__backgrounds" disabled={!ready || !cameraOn || busy}>
      <legend>Choose a background</legend>
      {CLASSROOM_BACKGROUNDS.map((choice) => <button type="button" key={choice.id} onClick={() => change(choice)}>
        <span aria-hidden="true" style={{ background: `linear-gradient(135deg, ${choice.colors.join(',')})` }} />
        {choice.label}
      </button>)}
    </fieldset>
    <div className="headless-studio__actions"><button type="button" disabled={!ready || busy || !background.active} onClick={() => change(null)}>Show the real room</button></div>
    {message ? <p className="headless-studio__result" role="status">{message}</p> : null}
  </section>;
}
