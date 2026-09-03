import React, { useCallback, useEffect, useRef, useState } from 'react';
import CapsuleHeadlessRoom from './CapsuleHeadlessRoom';
import { getMediaReadiness } from './capsuleMediaReadiness';
import { createSolutionCapsuleParticipantHandoff } from './solutionCapsuleParticipantHandoff';
import { useSolutionCapsuleParticipantHandoffLifecycle } from './useSolutionCapsuleParticipantHandoffLifecycle';
import { solutionRecipeJoinOptions } from './solutionCapsuleRecipe';
import { CapsuleMediaGrid } from './CapsuleMediaGrid';
import CapsuleRoomAudio from './CapsuleRoomAudio';
import { describeMediaControl, readMediaPermissions } from './capsuleMediaPermissions';
import './FamiliarChatCallParticipantRoute.css';
import { reserveGuestName } from './capsuleGuestNames';
import { capsuleMediaPageKey, ensureCapsulePageLimit } from './capsuleStreamPagination';

/**
 * Guest-only shell for a custom showcase participant. Redemption is performed
 * once by the handoff closure; the participant can leave the SDK session but
 * never receives the host-owned room controller or an end-room action.
 */
export default function SolutionCapsuleParticipantExperience({
  routeContext,
  onHistoryClean,
  pack,
  title,
  eyebrow = 'Private showcase invitation',
  mediaLabel = 'Guest media',
  // Lets a pack decide who belongs in its grid — a watcher is present in the
  // room but is not a camera, and only the pack knows that.
  mediaMatch = null,
  mediaOrder = null,
  mediaEmptyLabel = 'Nobody is sending audio or video yet.',
  audioIncludeParticipantNames = null,
  // Run once when the room is usable, for a pack that has something to say on
  // arrival. An effect rather than a render prop: announcing from inside render
  // is a side effect React is free to run twice, or not at all.
  onRoomReady = null,
  productClassName = '',
  mediaClassName = '',
  productSurface = null,
  renderProductSurface = null,
  renderMediaSurface = null,
  participantMediaControls = false,
  permissionExperience = 'default',
  mediaPageLimit = 0,
  participantLeftMessage = 'You left the guest room. This invitation cannot be reused here.',
  roomEndedMessage = 'The host ended this session. You can close this tab.',
  handoffFactory = createSolutionCapsuleParticipantHandoff,
  fetchImpl,
}) {
  const [joinOptions, setJoinOptions] = useState(null);
  const [parameters, setParameters] = useState({});
  const [roomControls, setRoomControls] = useState(null);
  const [status, setStatus] = useState('redeeming');
  const [message, setMessage] = useState('Preparing the guest invitation…');
  const [retryKey, setRetryKey] = useState(0);
  const [participantMicOn, setParticipantMicOn] = useState(false);
  const [participantCameraOn, setParticipantCameraOn] = useState(false);
  // Set only from the redeemed server invitation. URL presentation hints are
  // never copied here, so a changed `as=viewer`/`as=guest` value cannot alter
  // the controls or projection after redemption.
  const [trustedRole, setTrustedRole] = useState(null);
  const [devices, setDevices] = useState({ mics: [], cameras: [] });
  const handoffRef = useRef(null);
  const controlsRef = useRef(null);
  const userLeavingRef = useRef(false);
  const exitHandledRef = useRef(false);
  const mountedRef = useRef(true);
  const liveParametersRef = useRef({});
  const everConnectedRef = useRef(false);
  const connectionPhaseRef = useRef('joining');

  const refreshConnection = useCallback((snapshot = {}) => {
    if (!mountedRef.current || exitHandledRef.current || userLeavingRef.current) return;
    let live = snapshot;
    try { live = snapshot.getCurrentParams?.() || snapshot; } catch (_) { /* retain the last publication */ }
    const ready = getMediaReadiness(live).ready;
    if (ready) everConnectedRef.current = true;
    if (!everConnectedRef.current) return;
    const next = ready ? 'ready' : 'reconnecting';
    if (connectionPhaseRef.current === next) return;
    connectionPhaseRef.current = next;
    if (live !== snapshot) setParameters(live);
    setStatus(next);
    setMessage(ready ? 'You are connected.' : 'Connection interrupted. Waiting for the room connection to recover; the class has not been confirmed as ended.');
  }, []);

  const fail = useCallback(() => {
    if (mountedRef.current) {
      setStatus('error');
      setMessage('This guest invitation could not be joined. Try again from the original link.');
    }
  }, []);

  // Join under the name the invitation reserved.
  //
  // When a host names an invitation the server holds that name for it, and
  // joining as "Guest" instead is refused — the guest sat on "Joining the
  // active guest room…" indefinitely with nothing visibly wrong. Unnamed
  // invitations are unaffected and still join as Guest.
  const onRedeemed = useCallback((result) => {
    setTrustedRole(result.data.role || 'guest');
    setStatus('joining');
    setMessage('Joining the active guest room…');
    setJoinOptions(solutionRecipeJoinOptions({
      role: 'participant',
      roomName: result.data.roomName,
      userName: result.data.assignedName || reserveGuestName('Guest'),
    }));
  }, []);
  const onRedeemStart = useCallback(() => { setTrustedRole(null); setStatus('redeeming'); setMessage('Preparing the guest invitation…'); }, []);
  const handoff = useSolutionCapsuleParticipantHandoffLifecycle({ routeContext, expectedPack: pack, handoffFactory, fetchImpl, onHistoryClean, retryKey, handoffRef, onStart: onRedeemStart, onRedeemed, onFailure: fail });

  const onSourceParameters = useCallback((next) => {
    if (!mountedRef.current || exitHandledRef.current) return;
    /* A window onto the live bag, for local diagnosis only.
     *
     * Media faults on this side are invisible from the outside: the card looks
     * the same whether the roster is empty, the producer id is missing or the
     * consumer never delivered a track. Stripped from production builds. */
    if (process.env.NODE_ENV !== 'production') {
      try { window.__capsuleParticipantParams = next || {}; } catch (_) { /* ignore */ }
    }
    setParameters(next || {});
    liveParametersRef.current = next || {};
    refreshConnection(next || {});
  }, [refreshConnection]);

  const onControls = useCallback((next) => { controlsRef.current = next; setRoomControls(next || null); }, []);

  const onAfterExit = useCallback(() => {
    if (!mountedRef.current || exitHandledRef.current) return;
    const userInitiated = userLeavingRef.current;
    userLeavingRef.current = false;
    exitHandledRef.current = true;
    handoffRef.current?.dispose?.();
    setJoinOptions(null);
    setTrustedRole(null);
    setStatus(userInitiated ? 'left' : 'ended');
    setMessage(userInitiated ? participantLeftMessage : roomEndedMessage);
  }, [participantLeftMessage, roomEndedMessage]);

  // `reloadOnExit={false}` correctly keeps this embedded participant route in
  // place when the host ends the room, but the SDK-owned meetingEnded handler
  // has no React callback for the surrounding product shell. Observe the same
  // semantic socket event so the shell can replace the live class with its
  // durable, explicit ended state instead of remaining stuck on IN CLASS.
  useEffect(() => {
    if (!joinOptions || exitHandledRef.current) return undefined;
    const sockets = [...new Set([parameters?.socket, parameters?.localSocket])]
      .filter((socket) => socket && (
        typeof socket.prependAny === 'function' || typeof socket.on === 'function'
      ));
    if (!sockets.length) return undefined;
    const handleMeetingEnded = () => {
      if (exitHandledRef.current || userLeavingRef.current) return;
      onAfterExit();
    };
    const observers = sockets.map((socket) => {
      if (typeof socket.prependAny === 'function') {
        const handler = (event) => { if (event === 'meetingEnded') handleMeetingEnded(); };
        socket.prependAny(handler);
        return { socket, handler, any: true };
      }
      socket.on('meetingEnded', handleMeetingEnded);
      return { socket, handler: handleMeetingEnded, any: false };
    });
    return () => observers.forEach(({ socket, handler, any }) => {
      if (any) socket.offAny?.(handler);
      else socket.off?.('meetingEnded', handler);
    });
  }, [joinOptions, onAfterExit, parameters?.localSocket, parameters?.socket]);

  // Readiness loss is not a semantic room end. Keep the engine and redeemed
  // invitation alive while the SDK reconnects; only explicit exit/end closes
  // this lifecycle. Poll pure refs too, since socket changes need not publish.
  useEffect(() => {
    if (!joinOptions) return undefined;
    const timer = window.setInterval(() => refreshConnection(liveParametersRef.current), 1000);
    return () => window.clearInterval(timer);
  }, [joinOptions, refreshConnection]);

  const leave = useCallback(async () => {
    const active = handoffRef.current;
    const leaveOrEnd = controlsRef.current?.leaveOrEnd;
    if (!active || typeof leaveOrEnd !== 'function') {
      setMessage('You can leave once you are connected.');
      return;
    }
    userLeavingRef.current = true;
    exitHandledRef.current = false;
    const result = await active.participantExit(leaveOrEnd);
    if (result?.ok === true) {
      // The ordinary SDK path invokes onAfterExit from leaveOrEnd. Keep this
      // fallback for adapters that confirm a semantic exit without doing so.
      if (!exitHandledRef.current) onAfterExit();
    } else {
      userLeavingRef.current = false;
      setMessage('Leaving the guest room was not confirmed. Try again.');
    }
  }, [onAfterExit]);

  const toggleParticipantMic = useCallback(async ({ requesting = false } = {}) => {
    const toggleMic = controlsRef.current?.toggleMic;
    if (typeof toggleMic !== 'function') {
      setMessage('Your microphone works once you are connected.');
      return;
    }
    const result = await toggleMic();
    if (result?.ok === true) {
      // `clickAudio` resolves successfully both when media changed and when it
      // only queued an approval request. Never paint a requested microphone as
      // live before the SDK reports an actual producer state.
      if (!requesting) setParticipantMicOn((value) => !value);
      setMessage(requesting ? 'Microphone request sent to the teacher.' : 'Microphone updated.');
    } else {
      setMessage(result?.error || 'Microphone change was not confirmed.');
    }
  }, []);

  /**
   * A contributor with only a mic button is not a contributor.
   *
   * The camera is the whole reason somebody is invited to a control room, and
   * the device pickers matter more than the toggles: a browser's default input
   * is routinely the wrong one, and a guest cannot fix that from the host side.
   */
  const toggleParticipantCamera = useCallback(async ({ requesting = false } = {}) => {
    const toggleCamera = controlsRef.current?.toggleCamera;
    if (typeof toggleCamera !== 'function') {
      setMessage('Your camera works once you are connected.');
      return;
    }
    const result = await toggleCamera();
    if (result?.ok === true) {
      // A successful SDK call may mean "request queued", not "camera on".
      // Preserve that distinction until the host accepts and the learner
      // presses again to publish.
      if (!requesting) setParticipantCameraOn((value) => !value);
      setMessage(requesting ? 'Camera request sent to the teacher.' : 'Camera updated.');
    } else {
      setMessage(result?.error || 'Camera change was not confirmed.');
    }
  }, []);

  useEffect(() => {
    if (status !== 'ready' || typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return undefined;
    let cancelled = false;
    navigator.mediaDevices.enumerateDevices().then((found) => {
      if (cancelled) return;
      const of = (kind, label) => found.filter((d) => d.kind === kind)
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `${label} ${i + 1}` }));
      setDevices({ mics: of('audioinput', 'Microphone'), cameras: of('videoinput', 'Camera') });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [status, participantMicOn, participantCameraOn]);

  const announcedRef = useRef(false);
  useEffect(() => {
    if (typeof onRoomReady !== 'function' || announcedRef.current) return;
    if (status !== 'ready' || parameters?.validated !== true || !roomControls) return;
    announcedRef.current = true;
    try { onRoomReady({ parameters, controls: roomControls }); } catch (_) { announcedRef.current = false; }
  }, [status, parameters, roomControls, onRoomReady]);

  const showMedia = ['joining', 'ready', 'reconnecting'].includes(status);
  const mediaReady = showMedia && status === 'ready';
  const roleValue = (value) => (typeof value === 'function' ? value(trustedRole) : value);
  const resolvedTitle = roleValue(title);
  const resolvedMediaLabel = roleValue(mediaLabel);
  const resolvedMediaEmptyLabel = roleValue(mediaEmptyLabel);
  const resolvedParticipantMediaControls = Boolean(roleValue(participantMediaControls));
  const resolvedMediaOrder = typeof mediaOrder === 'function'
    ? mediaOrder(parameters, trustedRole)
    : mediaOrder;
  const mediaPageKey = capsuleMediaPageKey(parameters, resolvedMediaOrder);
  const renderedProductSurface = typeof renderProductSurface === 'function'
    ? renderProductSurface({ parameters, controls: roomControls, status, trustedRole })
    : productSurface;
  const renderedMediaSurface = typeof renderMediaSurface === 'function'
    ? renderMediaSurface({ parameters, controls: roomControls, ready: mediaReady, status, trustedRole })
    : (
      <CapsuleMediaGrid
        parameters={parameters}
        ready={mediaReady}
        label={resolvedMediaLabel}
        className={mediaClassName}
        match={typeof mediaMatch === 'function' ? (state) => mediaMatch(state, parameters, trustedRole) : null}
        participantOrder={resolvedMediaOrder}
        emptyLabel={resolvedMediaEmptyLabel}
      />
    );

  // Custom surfaces can show more simultaneous tracks than the SDK-owned grid
  // page. Keep those consumers on-page, otherwise the SDK deliberately pauses
  // the extra tracks and their perfectly valid <video> elements decode the
  // 2x2 black placeholder. Re-apply after publications because room setup can
  // restore the account default after the participant has joined.
  useEffect(() => {
    if (!mediaReady || Number(mediaPageLimit) <= 1) return;
    const breakoutActive = parameters?.breakOutRoomStarted === true
      && parameters?.breakOutRoomEnded !== true;
    // A changed custom order means a formerly off-page consumer just became
    // visible. Re-run the SDK layout even if the numeric limit was raised
    // earlier; setting the number does not itself resume that consumer.
    // During a breakout the classroom projection selects the SDK-owned room
    // page itself. Re-running the generic reorder pass on every breakout
    // publication races that selection and makes peer cards detach/reappear.
    // Still apply a missing numeric limit, but let the classroom page activation
    // own the single resume/reflow transition.
    void ensureCapsulePageLimit(parameters, mediaPageLimit, { reflow: !breakoutActive });
    // The room identity and ordered programme are the semantic boundaries.
    // Depending on the entire SDK bag would reflow on every publication and
    // can itself create a render/layout loop.
  }, [mediaPageKey, mediaPageLimit, mediaReady, parameters.roomName, parameters.validated]);

  /**
   * The room's voices.
   *
   * Every participant surface rendered video and nothing else, so a guest could
   * see the people they were talking to and never hear one of them. Nothing on
   * screen suggested sound had been left out rather than broken, which is the
   * worst kind of omission: it is indistinguishable from a fault.
   */
  const roomAudio = (
    <CapsuleRoomAudio
      parameters={parameters}
      label={`${resolvedMediaLabel} audio`}
      includeParticipantNames={typeof audioIncludeParticipantNames === 'function'
        ? audioIncludeParticipantNames(parameters, trustedRole)
        : audioIncludeParticipantNames}
    />
  );

  // Read on every render rather than remembered: the room policy can change
  // mid-session, and a guest holding a stale answer is exactly the person this
  // is for. The read is pure — it never republishes the bag.
  const permissions = status === 'ready' ? readMediaPermissions(parameters) : null;
  const micControl = describeMediaControl(permissions?.microphone, 'audio');
  const cameraControl = describeMediaControl(permissions?.camera, 'video');

  /**
   * A request that has been sent should look sent.
   *
   * Pressing "Ask to turn camera on" changed nothing on screen: same label, same
   * enabled button, no acknowledgement. So a learner could not tell a request
   * still waiting from one the teacher had never seen — and when approval did
   * arrive there was nothing to mark the difference either. People pressed it
   * repeatedly, which raises the same hand again rather than louder.
   *
   * Cleared when the permission stops needing approval, which is exactly what
   * approval changes.
   */
  const [asked, setAsked] = useState({ audio: false, video: false });
  const audioRequestState = parameters?.audioRequestState || null;
  const videoRequestState = parameters?.videoRequestState || null;
  const micApproved = audioRequestState === 'accepted' || Boolean(parameters?.micAction);
  const cameraApproved = videoRequestState === 'accepted' || Boolean(parameters?.videoAction);
  const micNeedsRequest = Boolean(permissions?.microphone?.needsApproval) && !micApproved;
  const cameraNeedsRequest = Boolean(permissions?.camera?.needsApproval) && !cameraApproved;
  const micPending = micNeedsRequest && (asked.audio || audioRequestState === 'pending');
  const cameraPending = cameraNeedsRequest && (asked.video || videoRequestState === 'pending');
  const micRejected = micNeedsRequest && audioRequestState === 'rejected';
  const cameraRejected = cameraNeedsRequest && videoRequestState === 'rejected';
  const approvalGated = permissionExperience === 'approval-gated';
  const [permissionNotice, setPermissionNotice] = useState(null);
  const previousRequestStateRef = useRef({ audio: null, video: null });

  // A teacher response is easy to miss while the learner is watching the
  // classroom surface. Announce the transition as a short, high-contrast
  // notice, then let the ordinary persistent helper text take over.
  useEffect(() => {
    if (!approvalGated) return undefined;
    const changes = [
      ['audio', audioRequestState, 'microphone'],
      ['video', videoRequestState, 'camera'],
    ];
    const response = changes.find(([kind, state]) => (
      (state === 'accepted' || state === 'rejected')
      && previousRequestStateRef.current[kind] !== state
    ));
    previousRequestStateRef.current = {
      audio: audioRequestState,
      video: videoRequestState,
    };
    if (!response) return undefined;
    const [, state, noun] = response;
    setPermissionNotice({
      state,
      text: state === 'accepted'
        ? `Teacher approved your ${noun}. You can turn it on now.`
        : `Teacher declined your ${noun} request.`,
    });
    const timer = window.setTimeout(() => setPermissionNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [approvalGated, audioRequestState, videoRequestState]);

  const showMicDevice = devices.mics.length > 0
    && (!approvalGated || !permissions?.microphone?.needsApproval || micApproved || participantMicOn);
  const showCameraDevice = devices.cameras.length > 0
    && (!approvalGated || !permissions?.camera?.needsApproval || cameraApproved || participantCameraOn);
  useEffect(() => {
    if ((!micNeedsRequest || audioRequestState === 'rejected') && asked.audio) {
      setAsked((v) => ({ ...v, audio: false }));
    }
    if ((!cameraNeedsRequest || videoRequestState === 'rejected') && asked.video) {
      setAsked((v) => ({ ...v, video: false }));
    }
  }, [audioRequestState, cameraNeedsRequest, micNeedsRequest, videoRequestState, asked.audio, asked.video]);
  return (
    <section
      className={`solution-capsule-participant ${productClassName}`.trim()}
      aria-labelledby={`${pack}-participant-title`}
      data-testid={`${pack}-participant-experience`}
      data-participant-state={status}
      data-pack={pack}
      data-participant-role={trustedRole || 'pending'}
    >
      <header className="solution-capsule-participant__header">
        <div>
          <p className="solution-capsule-participant__eyebrow">{eyebrow}</p>
          <h2 id={`${pack}-participant-title`}>{resolvedTitle}</h2>
          <span>Accountless guest access with a short-lived participant session.</span>
        </div>
        <strong>{status === 'ready' ? 'CONNECTED' : status === 'error' ? 'UNAVAILABLE' : status.toUpperCase()}</strong>
      </header>
      {renderedProductSurface}
      <div className="solution-capsule-participant__media-frame">
        {renderedMediaSurface}
      {roomAudio}
      </div>
      {joinOptions && handoff ? (
        <CapsuleHeadlessRoom
          joinOptions={joinOptions}
          credentials={handoff.sdkCredentials}
          joinMediaSFURoom={handoff.joinMediaSFURoom}
          sourceParameters={parameters}
          onSourceParameters={onSourceParameters}
          onControls={onControls}
          onAfterExit={onAfterExit}
          mediaCardVariant="capsule"
        />
      ) : null}
      {resolvedParticipantMediaControls && status === 'ready' ? (
        <div className="solution-capsule-participant__media-controls" role="group" aria-label="Your camera and microphone">
          {/* The host decides what a guest may turn on, and the guest should be
            * told before pressing rather than after. When the room asks for
            * approval the control is deliberately still live — pressing it
            * raises a request — so it is relabelled, not disabled. */}
          <button
            type="button"
            aria-pressed={participantMicOn}
            disabled={micControl.disabled || micPending}
            title={micPending ? 'Waiting for the host to answer.' : micControl.hint || undefined}
            data-pending={micPending ? 'true' : 'false'}
            onClick={() => {
              if (micNeedsRequest) setAsked((v) => ({ ...v, audio: true }));
              void toggleParticipantMic({ requesting: micNeedsRequest });
            }}
          >
            {micPending
              ? 'Waiting for the teacher…'
              : micApproved && !participantMicOn
                ? 'Turn on microphone'
                : micRejected
                  ? 'Request declined — ask again later'
                  : micControl.label || (participantMicOn ? 'Mic on' : 'Mic off')}
          </button>
          <button
            type="button"
            aria-pressed={participantCameraOn}
            disabled={cameraControl.disabled || cameraPending}
            data-pending={cameraPending ? 'true' : 'false'}
            title={cameraControl.hint || undefined}
            onClick={() => {
              if (cameraNeedsRequest) setAsked((v) => ({ ...v, video: true }));
              void toggleParticipantCamera({ requesting: cameraNeedsRequest });
            }}
          >
            {cameraPending
              ? 'Waiting for the teacher…'
              : cameraApproved && !participantCameraOn
                ? 'Turn on camera'
                : cameraRejected
                  ? 'Request declined — ask again later'
                  : cameraControl.label || (participantCameraOn ? 'Camera on' : 'Camera off')}
          </button>
          {permissionNotice ? (
            <small
              className={`solution-capsule-participant__permission-alert is-${permissionNotice.state}`}
              role="alert"
              data-approval-notice="true"
            >
              {permissionNotice.text}
            </small>
          ) : null}
          {micPending || cameraPending || micApproved || cameraApproved || micRejected || cameraRejected ? (
            <small className="solution-capsule-participant__permission" role="status">
              {micPending || cameraPending
                ? 'Your request is with the teacher. Media stays off until it is approved.'
                : micRejected || cameraRejected
                  ? 'The teacher declined this request. The SDK will allow another request after its cooldown.'
                  : 'The teacher approved your request. Turn the approved media on when you are ready.'}
            </small>
          ) : null}
          {micControl.hint || cameraControl.hint ? (
            <small className="solution-capsule-participant__permission" role="status">
              {micControl.hint || cameraControl.hint}
            </small>
          ) : null}
          {showMicDevice ? (
            <label className="solution-capsule-participant__device">
              <span>Microphone</span>
              <select onChange={(event) => controlsRef.current?.selectMic?.(event.target.value)}>
                {devices.mics.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
              </select>
            </label>
          ) : null}
          {showCameraDevice ? (
            <label className="solution-capsule-participant__device">
              <span>Camera</span>
              <select onChange={(event) => controlsRef.current?.selectCamera?.(event.target.value)}>
                {devices.cameras.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
              </select>
            </label>
          ) : null}
        </div>
      ) : null}
      {status === 'ready' || status === 'joining' || status === 'reconnecting' ? (
        <button type="button" onClick={() => { void leave(); }} disabled={status === 'joining'}>
          {status === 'joining' ? 'Connecting…' : 'Leave guest room'}
        </button>
      ) : null}
      {status === 'error' ? <button type="button" onClick={() => setRetryKey((value) => value + 1)}>Try invitation again</button> : null}
      <p className="solution-capsule-participant__status" role="status" aria-live="polite">{message}</p>
    </section>
  );
}
