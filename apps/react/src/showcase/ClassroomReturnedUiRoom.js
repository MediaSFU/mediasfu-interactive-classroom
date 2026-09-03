import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CameraOff, Mic, MicOff, MonitorUp, Users } from 'lucide-react';
import ClassroomRecordingBridge from './ClassroomRecordingBridge';
import {
  MainAspectComponent,
  MainContainerComponent,
  MainScreenComponent,
  ModernBreakoutRoomsModal,
  ModernFlexibleGrid,
  ModernFlexibleVideo,
  ModernMediasfuGeneric,
  PreJoinPage,
  Whiteboard,
  confirmExit,
} from 'mediasfu-reactjs';
import { stopClassroomGroups } from './classroomLiveFeatures';
import './ClassroomReturnedUiRoom.css';

/**
 * Angle 2 — ModernMediasfuGeneric renders its own UI, and our components
 * render inside it. (Modern, not the plain `MediasfuGeneric`: the plain one is
 * a thin shell, so overriding it proves very little.)
 *
 * This is the angle nobody expects to exist. `returnUI={false}` (angle 1) and
 * importing single components (angle 3) are both obvious; what is not obvious
 * is that you can let the SDK own the whole layout, the whole lifecycle and
 * every modal, and still replace the parts that carry your brand — because
 * `uiOverrides` exposes **45 swap points**, from `mainContainer` down to
 * individual cards, buttons and every modal.
 *
 * An override is `{ component }` or `{ render }`. Both receive the component's
 * real props, so a replacement is a normal React component that reads what the
 * SDK would have drawn and draws it its own way. Nothing is re-derived.
 *
 * The cards below are the same media contract the rest of this site follows:
 * every participant gets a card, video is gated on having video (never on
 * `muted`, which is sender-driven and stays true until the first frame
 * decodes), self-camera mirrors and a screen share never does.
 */

function participantLabel(participant) {
  const name = participant?.name || participant?.member || 'Someone';
  if (typeof name !== 'string') return 'Someone';
  const clean = name.trim() || 'Someone';
  // MediaSFU's webinar self slot can concatenate its placeholder as stream
  // metadata is merged (`youyou`, `youyouyou`). It is not a meeting name and
  // should never leak into the visible card. Preserve every real member name;
  // normalize only that exact repeated placeholder family.
  return /^(?:you){2,}$/i.test(clean.replace(/\s+/g, '')) ? 'You' : clean;
}

/** Our video card, rendered by the SDK's own grid. */
function ClassroomVideoCard(props) {
  const { participant, videoStream, stream } = props;
  const source = videoStream || stream || null;
  const name = participantLabel(participant);
  const participantIdentity = String(
    participant?.name || participant?.member || participant?.producerId || participant?.id || '',
  ).replace(/\s+/g, '');
  // Live override props identify the local slot with MediaSFU's reserved
  // `youyou` placeholder instead of always supplying `isSelf`.
  const isSelf = props.isSelf === true || participant?.isSelf === true
    || /^(?:you){2,}$/i.test(participantIdentity);
  const isScreen = /screen/i.test(String(participant?.name || ''))
    || props.isScreen === true;
  const videoRef = useRef(null);

  React.useEffect(() => {
    const node = videoRef.current;
    if (!node || !source) return;
    if (node.srcObject !== source) node.srcObject = source;
    const play = node.play();
    if (play && typeof play.catch === 'function') play.catch(() => {});
  }, [source]);

  return (
    <div
      className={`returned-ui-card${isSelf ? ' is-self' : ''}`}
      data-testid="returned-ui-card"
      data-kind={isScreen ? 'screen' : 'camera'}
      data-self={isSelf ? 'true' : 'false'}
    >
      {source ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isSelf}
          // Self-camera mirrors so it reads like a mirror; a shared screen never
          // does, and is contained so slides are not cropped at the edges.
          style={isScreen
            ? { objectFit: 'contain' }
            : { transform: isSelf ? 'scaleX(-1)' : 'none', objectFit: isSelf ? 'contain' : 'cover' }}
        />
      ) : (
        <div className="returned-ui-card__identity"><i>{name.slice(0, 1).toUpperCase()}</i></div>
      )}
      <footer>
        <strong>{name}</strong>
        <span className="returned-ui-card__state">
          {participant?.muted ? <MicOff size={12} aria-hidden="true" /> : <Mic size={12} aria-hidden="true" />}
          {source ? <Camera size={12} aria-hidden="true" /> : <CameraOff size={12} aria-hidden="true" />}
        </span>
      </footer>
    </div>
  );
}

/** Our audio-only card. Present-but-invisible reads as broken, so it is a card. */
function ClassroomAudioCard(props) {
  const name = participantLabel(props.participant || { name: props.name });
  return (
    <div className="returned-ui-card is-audio" data-testid="returned-ui-card" data-kind="audio">
      <div className="returned-ui-card__identity"><i>{name.slice(0, 1).toUpperCase()}</i></div>
      <footer>
        <strong>{name}</strong>
        <span className="returned-ui-card__state">
          {props.participant?.muted ? <MicOff size={12} aria-hidden="true" /> : <Mic size={12} aria-hidden="true" />}
          <CameraOff size={12} aria-hidden="true" />
        </span>
      </footer>
    </div>
  );
}

function ClassroomMiniCard(props) {
  const name = participantLabel(props.participant || { name: props.name || props.initials });
  return (
    <div className="returned-ui-card is-mini" data-testid="returned-ui-card" data-kind="mini">
      <i>{name.slice(0, 1).toUpperCase()}</i>
      <span className="returned-ui-card__mini-copy">
        <strong>{name}</strong>
        <small>Camera and mic off</small>
      </span>
      <span className="returned-ui-card__state" aria-label="Camera and microphone are off">
        <MicOff size={12} aria-hidden="true" />
        <CameraOff size={12} aria-hidden="true" />
      </span>
    </div>
  );
}

const CONTROL_ICONS = Object.freeze({
  microphone: [Mic, MicOff],
  camera: [Camera, CameraOff],
  screen: [MonitorUp, MonitorUp],
  participants: [Users, Users],
});

function iconFor(button) {
  const label = String(button?.name || '').toLowerCase();
  const key = Object.keys(CONTROL_ICONS).find((candidate) => label.includes(candidate.slice(0, 5)));
  return key ? CONTROL_ICONS[key] : null;
}

/**
 * Our control bar. The SDK hands us its real button list — every entry keeps
 * its own `onPress`, `active` and `show` — so this only decides how they look.
 */
function ClassroomControlBar(props) {
  const options = props.options || {};
  const buttons = props.buttons || options.buttons || [];
  const direction = props.direction || options.direction;
  const alignment = props.alignment || options.alignment;
  const containerProps = props.containerProps || {};
  const isOverlayToolbar = typeof props.showAspect === 'boolean';
  const alignMap = { start: 'flex-start', center: 'center', end: 'flex-end' };
  // MediaSFU positions several toolbars with `style`/`className`. Dropping
  // those props turns every toolbar into a flex sibling of the media grid and
  // can squeeze the actual stage to zero width.
  const containerStyle = {
    ...(isOverlayToolbar ? {
      position: 'absolute',
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 9,
    } : null),
    ...(props.buttonsContainerStyle || {}),
    ...(containerProps.style || {}),
    ...props.style,
    ...(direction ? { flexDirection: direction === 'vertical' ? 'column' : 'row' } : null),
    ...(alignment ? { justifyContent: alignMap[alignment] || alignment } : null),
    ...(isOverlayToolbar && props.showAspect === false ? { display: 'none' } : null),
  };
  return (
    <div
      {...containerProps}
      className={['returned-ui-controls', containerProps.className, props.className]
        .filter(Boolean).join(' ')}
      style={containerStyle}
      role="group"
      aria-label="Class controls"
      data-testid="returned-ui-controls"
    >
      {buttons.filter((button) => button?.show !== false).map((button, index) => {
        const label = classroomControlLabel(button);
        // Some entries are not buttons at all.
        //
        // MediaSFU's button list mixes two shapes: ordinary entries with a
        // `name` and an `onPress`, and entries carrying a `customComponent` —
        // the recording timer, for one — which are meant to be placed as they
        // are. Rendering every entry as a labelled button turned six of those
        // into six buttons all reading "Control", which is worse than useless:
        // identical labels on controls that do different things.
        if (button?.customComponent) {
          if (!isSupportedClassroomControl(button)) return null;
          return (
            <button
              className={button.active ? 'is-active' : ''}
              key={label || `custom-${index}`}
              type="button"
              disabled={button.disabled === true}
              aria-label={label}
              aria-pressed={typeof button.active === 'boolean' ? button.active : undefined}
              onClick={() => button.onPress?.()}
            >
              <span className="returned-ui-controls__custom">{button.customComponent}</span>
              {button.name ? <span>{button.name}</span> : null}
            </button>
          );
        }
        // No name and nothing custom means there is nothing truthful to show.
        if (!isSupportedClassroomControl(button)) return null;

        const icons = iconFor(button);
        const Icon = icons ? (button.active ? icons[0] : icons[1]) : null;
        return (
          <button
            key={button.name || index}
            type="button"
            className={button.active ? 'is-active' : ''}
            disabled={button.disabled === true}
            aria-pressed={typeof button.active === 'boolean' ? button.active : undefined}
            onClick={() => button.onPress?.()}
          >
            {Icon ? <Icon size={14} aria-hidden="true" /> : null}
            <span>{button.name || label}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Our frame around the SDK's whole layout.
 *
 * Keep MediaSFU's real MainContainerComponent in the tree. Replacing it with a
 * plain div discarded the dimensions it calculates for MainAspect/MainScreen;
 * in a one-person webinar that could leave the main region at zero pixels and
 * push the only card into the mini grid. This wrapper changes presentation,
 * while the SDK still owns and publishes the measurements its children need.
 */
function ClassroomFrame(props) {
  const existingContainerProps = props.containerProps || {};
  const existingStyle = existingContainerProps.style || {};
  return (
    <div className="returned-ui-frame" data-testid="returned-ui-frame">
      <MainContainerComponent
        {...props}
        backgroundColor="transparent"
        padding={0}
        containerProps={{
          ...existingContainerProps,
          className: ['returned-ui-frame__sdk', existingContainerProps.className].filter(Boolean).join(' '),
          style: {
            ...existingStyle,
            maxWidth: '100%',
            minWidth: 0,
            overflow: 'hidden',
          },
        }}
      />
    </div>
  );
}

function classroomContainedMainFraction(defaultFraction = 0.94, containerHeightFraction = 1) {
  const boundary = Math.max(0, Number(containerHeightFraction) || 0);
  if (!boundary) return 0;
  const controlViewportFraction = Math.max(0, 1 - (Number(defaultFraction) || 0));
  return Math.max(0, Math.min(1, 1 - (controlViewportFraction / boundary)));
}

/**
 * MainAspect and SubAspect are siblings. The SDK expresses the controls as a
 * fraction of the viewport, while MainAspect's fraction is applied inside the
 * embedded room. Normalize that fraction so their heights add up to the room
 * boundary instead of overlapping the bottom of the cards.
 */
function ClassroomContainedMainAspect(props) {
  const embedded = React.useContext(ClassroomEmbeddedDimensions);
  return (
    <MainAspectComponent
      {...props}
      containerWidthFraction={embedded.width}
      containerHeightFraction={embedded.height}
      defaultFraction={classroomContainedMainFraction(props.defaultFraction, embedded.height)}
    />
  );
}

/** Returned UI keeps the SDK launcher, but the public showcase substitutes the
 * same truthful, non-recording configuration panel used by the bridge mode. */
function ClassroomSafeRecordingModal({ isRecordingModalVisible, onClose, parameters }) {
  if (!isRecordingModalVisible) return null;
  return (
    <div className="returned-ui-room__safe-recording" role="dialog" aria-label="Safe recording demonstration">
      <ClassroomRecordingBridge
        sourceParameters={parameters}
        eventType={parameters?.eventType || 'webinar'}
        initialOpen
        onClose={onClose}
      />
    </div>
  );
}

/**
 * MediaSFU owns the room planner in this mode. Its embedded modal can keep the
 * pre-start action row after the server has already split the room, though,
 * which leaves no visible route back to the main class. Keep the SDK modal and
 * add one idempotent authoritative recovery action to the open planner. It is
 * safe before or after a split and calls the same SDK stop operation as the
 * modal's own control.
 */
function ClassroomBreakoutRoomsModal(props) {
  const parameters = props.parameters || {};
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  return (
    <div className="returned-ui-room__breakouts">
      <ModernBreakoutRoomsModal {...props} />
      <div className="returned-ui-room__breakout-return">
        <button type="button" disabled={busy} onClick={async () => {
          setBusy(true);
          const outcome = await stopClassroomGroups(parameters);
          setBusy(false);
          setMessage(outcome?.ok === false ? outcome.error : '');
        }}>
          {busy ? 'Bringing everyone back…' : 'Bring everyone back'}
        </button>
        <small>Safe to use at any time; this never starts or rearranges groups.</small>
        {message ? <p role="status">{message}</p> : null}
      </div>
    </div>
  );
}

/* SDK-owned panels are not mounted by this embedded classroom. Rendering
   their launchers made a click look accepted while no useful panel appeared.
   Raise Hand also has no classroom message/queue workflow behind it. */
const UNSUPPORTED_EMBEDDED_CONTROLS = /(?:raise\s*hand|manage\s+participant\s+requests|^requests?(?:\s*\(\d+\))?$)/i;

function classroomControlLabel(button) {
  return String(button?.name || button?.tooltip || '').trim();
}

function isSupportedClassroomControl(button) {
  const label = classroomControlLabel(button);
  return Boolean(label) && !UNSUPPORTED_EMBEDDED_CONTROLS.test(label);
}

/**
 * Keep MediaSFU's screen and its webinar/conference rules, but size it from
 * the embedded parent instead of the whole browser window.
 *
 * The standalone classroom keeps one measured boundary for its embedded room.
 * This adapter supplies those measurements while delegating all layout
 * decisions—including whether a main grid exists—to MediaSFU React 4.3.1.
 */
function ClassroomContainedMainScreen(props) {
  const embedded = React.useContext(ClassroomEmbeddedDimensions);
  const existingContainerProps = props.containerProps || {};
  const viewportWidth = typeof window === 'undefined' ? 0 : window.innerWidth;
  const viewportHeight = typeof window === 'undefined' ? 0 : window.innerHeight;
  const width = Math.max((viewportWidth * embedded.width) - (props.sidebarWidth || 0), 0);
  const mainFraction = props.showControls
    ? classroomContainedMainFraction(props.defaultFraction, embedded.height)
    : 1;
  const height = Math.max(
    viewportHeight * embedded.height * mainFraction,
    0,
  );
  const isWideScreen = width >= 768 || width > 1.5 * (height || 1);
  const mainShare = Math.max(0, Math.min(100, props.mainSize || 0)) / 100;
  const containedSizes = props.doStack
    ? (isWideScreen
      ? {
        mainHeight: height,
        otherHeight: height,
        mainWidth: Math.floor(mainShare * width),
        otherWidth: Math.floor((1 - mainShare) * width),
      }
      : {
        mainHeight: Math.floor(mainShare * height),
        otherHeight: Math.floor((1 - mainShare) * height),
        mainWidth: width,
        otherWidth: width,
      })
    : {
      mainHeight: height,
      otherHeight: height,
      mainWidth: width,
      otherWidth: width,
    };

  React.useEffect(() => {
    if (typeof props.updateComponentSizes === 'function') {
      // `internal=true` publishes the classroom's measured embedded dimensions
      // without triggering a second external resize calculation.
      props.updateComponentSizes(containedSizes, true);
    }
  }, [
    containedSizes.mainHeight,
    containedSizes.mainWidth,
    containedSizes.otherHeight,
    containedSizes.otherWidth,
    props.updateComponentSizes,
  ]);

  const renderContainedChild = (options) => {
    const correctedChild = React.cloneElement(options.child, {
      width: options.computedStyle.width,
      height: options.computedStyle.height,
      style: {
        ...(options.child.props.style || {}),
        ...options.computedStyle,
      },
    });
    return typeof props.renderChild === 'function'
      ? props.renderChild({ ...options, child: correctedChild })
      : correctedChild;
  };

  return (
    <ClassroomContainedLayout.Provider value={containedSizes}>
      <MainScreenComponent
        {...props}
        componentSizes={containedSizes}
        defaultFraction={mainFraction}
        updateComponentSizes={(sizes) => props.updateComponentSizes?.(sizes, true)}
        renderChild={renderContainedChild}
        containerWidthFraction={embedded.width}
        containerHeightFraction={embedded.height}
        containerProps={{
          ...existingContainerProps,
          'data-classroom-contained-screen': 'true',
          'data-classroom-main-width': String(Math.round(containedSizes.mainWidth)),
          'data-classroom-other-width': String(Math.round(containedSizes.otherWidth)),
        }}
      />
    </ClassroomContainedLayout.Provider>
  );
}

function ClassroomContainedFlexibleVideo(props) {
  const layout = React.useContext(ClassroomContainedLayout);
  const containerProps = props.containerProps || {};
  const rowProps = props.rowProps || {};
  const cellProps = props.cellProps || {};
  return (
    <ModernFlexibleVideo
      {...props}
      customWidth={layout?.mainWidth ?? props.customWidth}
      customHeight={layout?.mainHeight ?? props.customHeight}
      containerProps={{
        ...containerProps,
        'data-classroom-contained-video': 'true',
        style: {
          ...(containerProps.style || {}),
          flex: '1 1 0',
          minWidth: 0,
          width: '100%',
          maxWidth: '100%',
        },
      }}
      rowProps={{
        ...rowProps,
        style: { ...(rowProps.style || {}), minWidth: 0 },
      }}
      cellProps={{
        ...cellProps,
        style: {
          ...(cellProps.style || {}),
          flex: '1 1 auto',
          width: '100%',
          minWidth: 0,
        },
      }}
    />
  );
}

function ClassroomContainedFlexibleGrid(props) {
  const layout = React.useContext(ClassroomContainedLayout);
  return (
    <ModernFlexibleGrid
      {...props}
      customWidth={layout?.otherWidth ?? props.customWidth}
    />
  );
}

function classroomRestingMainSize(eventType) {
  if (eventType === 'webinar') return 67;
  if (eventType === 'broadcast') return 100;
  return 0;
}

function classroomWhiteboardMainSize(parameters, boardStarted) {
  // `shareScreenStarted` cannot be used here: the SDK sets that same flag to
  // true while a whiteboard is active, then clears it only *after* invoking the
  // whiteboard-ended callbacks. Treating it as a separate screen share would
  // leave the stopped board at 84% and recreate the frozen canvas.
  const screenShareActive = Boolean(parameters.screenShareActive);
  return boardStarted || screenShareActive
    ? 84
    : classroomRestingMainSize(parameters.eventType);
}

/**
 * Keep whiteboard teardown observable by the returned-UI room.
 *
 * Wrapping the two whiteboard lifecycle setters keeps the embedded classroom's
 * local layout projection synchronized with the SDK at both ends of a board
 * session. The SDK remains the source of truth for the whiteboard itself.
 */
function ClassroomLifecycleWhiteboard(props) {
  const parameters = props.parameters || {};
  const [boardActive, setBoardActive] = useState(Boolean(props.showAspect));

  useEffect(() => {
    setBoardActive(Boolean(props.showAspect));
  }, [props.showAspect]);

  const lifecycleParameters = useMemo(() => ({
    ...parameters,
    updateWhiteboardStarted: (started) => {
      parameters.updateWhiteboardStarted?.(started);
      setBoardActive(Boolean(started));
      parameters.updateMainHeightWidth?.(
        classroomWhiteboardMainSize(parameters, Boolean(started)),
      );
    },
    updateWhiteboardEnded: (ended) => {
      parameters.updateWhiteboardEnded?.(ended);
      if (ended) {
        setBoardActive(false);
        parameters.updateMainHeightWidth?.(
          classroomWhiteboardMainSize(parameters, false),
        );
      }
    },
  }), [parameters]);

  return (
    <Whiteboard
      {...props}
      parameters={lifecycleParameters}
      showAspect={boardActive}
    />
  );
}

function ClassroomLoading({ isVisible }) {
  if (!isVisible) return null;
  return (
    <div className="returned-ui-loading" role="status">
      <i aria-hidden="true" />
      <span>Getting the class ready…</span>
    </div>
  );
}

/**
 * The trap that makes this angle look broken.
 *
 * `noUIPreJoinOptions` is honoured **only when `returnUI` is false**:
 * `PreJoinPage` auto-proceeds under `if (!returnUI && noUIPreJoinOptions)` and
 * otherwise renders its join wizard. So a returned-UI room built from a session
 * this page already provisioned sits on a name-and-room form forever, and the
 * SDK's own unstyled form is what a reader sees.
 *
 * `uiOverrides.preJoinPage` is the way through: render the real component, with
 * `returnUI={false}` forced on that component alone. The wizard is skipped, the
 * join options are used, and the room UI above it stays fully returned.
 */
function autoJoinPreJoinPage(joinOptionsRef) {
  return function ClassroomAutoJoin(props) {
    return (
      <div className="returned-ui-joining" data-testid="returned-ui-joining">
        <PreJoinPage {...props} returnUI={false} noUIPreJoinOptions={joinOptionsRef.current} />
        <i aria-hidden="true" />
        <span>Opening the class…</span>
      </div>
    );
  };
}

function ClassroomAlert({ visible, message, type }) {
  if (!visible || !message) return null;
  return (
    <div className={`returned-ui-alert is-${type || 'info'}`} role="status" data-testid="returned-ui-alert">
      {message}
    </div>
  );
}

/**
 * The share of the window height this embedded room occupies. Kept next to
 * the stylesheet's desktop target: `.returned-ui-frame { height: 74vh }`.
 */
const ROOM_HEIGHT_FRACTION = 0.74;

export const ClassroomEmbeddedDimensions = React.createContext({
  width: 1,
  height: ROOM_HEIGHT_FRACTION,
});
const ClassroomContainedLayout = React.createContext(null);

export default function ClassroomReturnedUiRoom({
  joinOptions,
  credentials,
  createMediaSFURoom,
  onSourceParameters,
  onControls,
  onControlError,
}) {
  const seedRef = useRef({});
  const sourceParametersRef = useRef(seedRef.current);
  const exitPromiseRef = useRef(null);
  const exitConfirmationRef = useRef(null);
  const controlErrorRef = useRef(onControlError);
  controlErrorRef.current = onControlError;

  /**
   * Every override component must keep the same identity for the life of this
   * room, and that is not a style preference — it is what makes this angle work
   * at all.
   *
   * The SDK wraps each override as `WithOverride(Component)`. React compares
   * element types by reference, so a component rebuilt on any render is a *new
   * type*: the entire returned tree unmounts and remounts, every frame. What
   * that looked like in practice was "Maximum update depth exceeded" thrown
   * from the SDK's own pagination, a control bar adrift at the bottom of a tall
   * empty box, and no media at all — none of which points at the real cause.
   *
   * Only `preJoinPage` needs live data, so the data moves rather than the
   * component: the join options sit in a ref the component reads at render
   * time, and the component itself is built exactly once.
   */
  /**
   * The share of the window this room's box actually occupies, measured.
   *
   * MediaSFU computes its layout from `window.innerWidth`/`innerHeight`. Left
   * alone, a room embedded in a page claims the whole viewport: the grid ran
   * 70px past the right edge of its own container and the control bar lost its
   * first button off the left. Guessing the fractions is no better, because the
   * page's own padding changes with the breakpoint — so they are measured from
   * the box and kept current as it resizes.
   */
  const roomRef = useRef(null);
  const [fractions, setFractions] = useState({ width: 1, height: ROOM_HEIGHT_FRACTION });

  useEffect(() => {
    const host = roomRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return undefined;
    // The frame is mounted by the SDK as an override, so we never hold a ref to
    // it — it is found under our own wrapper instead. Until it exists, the
    // wrapper is the honest stand-in for the space available.
    const measure = () => {
      const node = host.querySelector('[data-testid="returned-ui-frame"]') || host;
      const box = node.getBoundingClientRect();
      const width = window.innerWidth || 1;
      const height = window.innerHeight || 1;
      if (!box.width || !box.height) return;
      setFractions((current) => {
        const next = {
          width: Math.min(1, box.width / width),
          height: Math.min(1, box.height / height),
        };
        // Re-rendering the whole room on sub-pixel jitter is not worth it.
        const same = Math.abs(next.width - current.width) < 0.01
          && Math.abs(next.height - current.height) < 0.01;
        return same ? current : next;
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const joinOptionsRef = useRef(joinOptions);
  joinOptionsRef.current = joinOptions;
  const autoJoinRef = useRef(null);
  if (!autoJoinRef.current) autoJoinRef.current = autoJoinPreJoinPage(joinOptionsRef);

  /**
   * The SDK publishes its parameter bag from inside its own render pass, so
   * handing it straight to a parent's setter updates that parent mid-render —
   * React's "Cannot update a component while rendering a different component".
   * Deferring by a task puts the update after the pass has finished, which is
   * where a state change belongs. Nothing is lost: the refresh tick that reads
   * this bag runs on a much longer interval.
   */
  const publishRef = useRef(onSourceParameters);
  publishRef.current = onSourceParameters;
  const pendingPublicationRef = useRef(null);
  const publicationTimerRef = useRef(null);
  const handleSourceParameters = useCallback((next) => {
    // Controls must read the current SDK bag synchronously. The outward
    // publication is deliberately deferred to avoid updating the parent from
    // inside the SDK's render, but an exit pressed during that task boundary
    // still has to address the real room and socket.
    sourceParametersRef.current = next || {};
    if (next?.validated === false
      && next?.socket?.connected !== true
      && next?.localSocket?.connected !== true) {
      exitConfirmationRef.current?.();
    }
    if (process.env.NODE_ENV !== 'production') {
      try {
        window.__classroomReturnedDiagnostic = {
          validated: next?.validated === true,
          host: String(next?.islevel || '') === '2',
          memberPresent: typeof next?.member === 'string' && next.member.length > 0,
          roomPresent: typeof next?.roomName === 'string' && next.roomName.length > 0,
          primaryConnected: next?.socket?.connected === true,
          primaryHasId: Boolean(next?.socket?.id),
          localConnected: next?.localSocket?.connected === true,
          localHasId: Boolean(next?.localSocket?.id),
          exitState: window.__classroomReturnedDiagnostic?.exitState || 'idle',
        };
      } catch (_) { /* local diagnostic state is optional */ }
    }
    // Preserve the newest bag, while coalescing publications made during one
    // SDK render. Scheduling every publication separately created a growing
    // task queue under returned-ui even though only the newest bag can be read.
    pendingPublicationRef.current = next;
    if (publicationTimerRef.current !== null) return;
    publicationTimerRef.current = window.setTimeout(() => {
      publicationTimerRef.current = null;
      const latest = pendingPublicationRef.current;
      pendingPublicationRef.current = null;
      if (typeof publishRef.current === 'function') publishRef.current(latest);
    }, 0);
  }, []);
  useEffect(() => () => {
    if (publicationTimerRef.current !== null) window.clearTimeout(publicationTimerRef.current);
    publicationTimerRef.current = null;
    pendingPublicationRef.current = null;
  }, []);

  const leaveOrEnd = useCallback(async () => {
    if (exitPromiseRef.current) return exitPromiseRef.current;
    const exitPromise = (async () => {
      let parameters = sourceParametersRef.current || {};
      try {
        if (typeof parameters.getUpdatedAllParams === 'function') {
          parameters = parameters.getUpdatedAllParams() || parameters;
        }
      } catch (_) { /* use the newest published bag */ }
      const socket = parameters?.socket;
      if (!socket || typeof socket.emit !== 'function' || !parameters?.member || !parameters?.roomName) {
        throw new Error('Room exit is unavailable until the signaling connection is ready.');
      }
      // `confirmExit` only emits `disconnectUser`; its returned promise is not
      // an acknowledgement. Deleting the managed-room lease immediately after
      // that emit can win the race against the controller and strand learners
      // in an apparently live room. The server's semantic `meetingEnded`
      // event is the authoritative hand-off point for broker cleanup.
      await new Promise((resolve, reject) => {
        const sockets = [...new Set([socket, parameters.localSocket])]
          .filter((candidate) => candidate && typeof candidate.on === 'function');
        if (!sockets.length) {
          reject(new Error('Room end confirmation is unavailable on the signaling connection.'));
          return;
        }
        let settled = false;
        const cleanup = () => {
          window.clearTimeout(timer);
          sockets.forEach((candidate) => candidate.off?.('meetingEnded', handleMeetingEnded));
          if (exitConfirmationRef.current === handleTerminalState) exitConfirmationRef.current = null;
        };
        const finish = (error) => {
          if (settled) return;
          settled = true;
          cleanup();
          if (process.env.NODE_ENV !== 'production') {
            try {
              window.__classroomReturnedDiagnostic = {
                ...(window.__classroomReturnedDiagnostic || {}),
                exitState: error ? 'failed' : 'confirmed',
              };
            } catch (_) { /* local diagnostic state is optional */ }
          }
          if (error) reject(error); else resolve();
        };
        const handleMeetingEnded = () => finish();
        const handleTerminalState = () => finish();
        const timer = window.setTimeout(() => {
          finish(new Error('MediaSFU did not confirm that the class ended. Try again.'));
        }, 10000);
        sockets.forEach((candidate) => candidate.on('meetingEnded', handleMeetingEnded));
        exitConfirmationRef.current = handleTerminalState;
        if (process.env.NODE_ENV !== 'production') {
          try {
            window.__classroomReturnedDiagnostic = {
              ...(window.__classroomReturnedDiagnostic || {}),
              exitState: 'requested',
            };
          } catch (_) { /* local diagnostic state is optional */ }
        }
        Promise.resolve(confirmExit({
          socket,
          localSocket: parameters.localSocket,
          member: parameters.member,
          roomName: parameters.roomName,
          ban: false,
        })).catch((error) => finish(error));
      });
      return { ok: true };
    })().catch((error) => {
      const reason = error?.message || 'The room exit request failed.';
      if (typeof controlErrorRef.current === 'function') controlErrorRef.current(reason);
      return { ok: false, error: reason };
    });
    exitPromiseRef.current = exitPromise;
    const result = await exitPromise;
    if (!result.ok) exitPromiseRef.current = null;
    return result;
  }, []);

  useEffect(() => {
    if (typeof onControls !== 'function') return undefined;
    onControls({ leaveOrEnd });
    return () => onControls(null);
  }, [leaveOrEnd, onControls]);

  const uiOverrides = useMemo(() => ({
    preJoinPage: { component: autoJoinRef.current },
    mainContainer: { component: ClassroomFrame },
    mainAspect: { component: ClassroomContainedMainAspect },
    mainScreen: { component: ClassroomContainedMainScreen },
    flexibleVideo: { component: ClassroomContainedFlexibleVideo },
    flexibleGrid: { component: ClassroomContainedFlexibleGrid },
    flexibleGridAlt: { component: ClassroomContainedFlexibleGrid },
    whiteboard: { component: ClassroomLifecycleWhiteboard },
    videoCard: { component: ClassroomVideoCard },
    audioCard: { component: ClassroomAudioCard },
    miniCard: { component: ClassroomMiniCard },
    controlButtons: { component: ClassroomControlBar },
    controlButtonsAlt: { component: ClassroomControlBar },
    controlButtonsTouch: { component: ClassroomControlBar },
    loadingModal: { component: ClassroomLoading },
    alert: { component: ClassroomAlert },
    recordingModal: { component: ClassroomSafeRecordingModal },
    breakoutRoomsModal: { component: ClassroomBreakoutRoomsModal },
  }), []);

  return (
    <ClassroomEmbeddedDimensions.Provider value={fractions}>
      <div className="returned-ui-room" data-testid="classroom-returned-ui-room" ref={roomRef}>
        <ModernMediasfuGeneric
        PrejoinPage={PreJoinPage}
        returnUI
        reloadOnExit={false}
        connectMediaSFU
        credentials={credentials}
        noUIPreJoinOptions={joinOptions}
        createMediaSFURoom={createMediaSFURoom}
        sourceParameters={seedRef.current}
        updateSourceParameters={handleSourceParameters}
        customVideoCard={ClassroomVideoCard}
        customAudioCard={ClassroomAudioCard}
        customMiniCard={ClassroomMiniCard}
        uiOverrides={uiOverrides}
        // The room is embedded in a page, not given the page.
        //
        // MediaSFU computes its layout from the window, so left at the default
        // it claimed the whole viewport from inside a section: one portrait
        // cell over a thousand pixels tall, a control bar stranded at the
        // bottom of it, and a participant's initial blown up to the height of
        // the box. These fractions tell it what share of the window this
        // container actually occupies, and the stylesheet holds the box to the
        // same size so the two agree.
        containerHeightFraction={fractions.height}
        containerWidthFraction={fractions.width}
        />
      </div>
    </ClassroomEmbeddedDimensions.Provider>
  );
}

export {
  ClassroomAudioCard,
  ClassroomContainedMainScreen,
  ClassroomContainedMainAspect,
  ClassroomBreakoutRoomsModal,
  ClassroomControlBar,
  ClassroomFrame,
  ClassroomLifecycleWhiteboard,
  ClassroomMiniCard,
  ClassroomVideoCard,
  classroomRestingMainSize,
  classroomContainedMainFraction,
  classroomWhiteboardMainSize,
  isSupportedClassroomControl,
};
