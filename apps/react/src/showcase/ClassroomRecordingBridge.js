import React, { useCallback, useMemo, useState } from 'react';
import { ModernRecordingModal } from 'mediasfu-reactjs';
import { inlineContentProps } from './sdkInlinePanel';
import './ClassroomRecordingBridge.css';

/**
 * The bridge angle: this page drives the room itself, but the recording panel
 * below is MediaSFU's own `RecordingModal`, dropped into our layout and
 * restyled through the hooks it publishes. None of it is a copy.
 *
 * Two things make that possible:
 *
 *  - `startRecording` and `confirmRecording` are *our* functions. The component
 *    renders the interface and calls what we hand it, so the real panel can sit
 *    on a public page and record nobody. See `refuseRecording` below.
 *  - every wrapper it renders takes a `*Props` override, so the look is ours
 *    while the controls, the option lists and the behaviour stay the SDK's.
 *
 * **`ModernRecordingModal`, not `RecordingModal`.** The two take the same props
 * — `ModernRecordingModalProps extends RecordingModalOptions` — but only the
 * Modern one implements `renderMode`. The legacy component declares it and
 * never reads it, so "inline" there is a fixed full-screen overlay. See
 * `sdkInlinePanel.js`.
 */

/** Plain words for the SDK's option values. The panel's own labels are its to
 * write; anything *we* say back to a teacher has to read like a classroom. */
const MEDIA_KINDS = Object.freeze({ video: 'video and sound', audio: 'sound only' });
const AUDIO_SOURCES = Object.freeze({
  all: 'everyone in the class',
  onScreen: 'whoever is on screen',
  host: 'the teacher',
});
const VIDEO_SOURCES = Object.freeze({
  all: 'everyone on screen',
  mainScreen: 'the main screen, including anything shared',
});
const ORIENTATIONS = Object.freeze({
  landscape: 'landscape',
  portrait: 'portrait',
  all: 'whichever way the class is framed',
});

/**
 * Reads the current selection back the way a teacher would describe it. It has
 * to be exact — reading a selection back wrongly is worse than not reading it
 * back at all — so picture-only settings are left out of a sound-only capture,
 * and a narrowed sound source is named even when a picture is being kept.
 */
export function describeRecordingChoice(settings = {}) {
  const sound = AUDIO_SOURCES[settings.recordingAudioOptions] || AUDIO_SOURCES.all;
  if (settings.recordingMediaOptions === 'audio') return `${MEDIA_KINDS.audio}, from ${sound}`;
  const picture = VIDEO_SOURCES[settings.recordingVideoOptions] || VIDEO_SOURCES.all;
  const soundClause = settings.recordingAudioOptions === 'all' ? '' : `, with sound from ${sound}`;
  const orientation = ORIENTATIONS[settings.recordingOrientationVideo] || ORIENTATIONS.landscape;
  const names = settings.recordingNameTags ? 'names shown' : 'names hidden';
  return `${MEDIA_KINDS.video} of ${picture}${soundClause}, in ${orientation}, with ${names}`;
}

/** The defaults a classroom would sensibly start from. */
const BASE_SETTINGS = Object.freeze({
  recordPaused: false,
  recordingMediaOptions: 'video',
  recordingAudioOptions: 'all',
  recordingVideoOptions: 'all',
  recordingAddHLS: false,
  recordingVideoType: 'fullDisplay',
  recordingDisplayType: 'media',
  recordingBackgroundColor: '#0b1420',
  recordingNameTagsColor: '#eef8ff',
  recordingOrientationVideo: 'landscape',
  recordingNameTags: true,
  recordingAddText: false,
  recordingCustomText: '',
  recordingCustomTextPosition: 'top',
  recordingCustomTextColor: '#41e3bd',
});

const SETTING_KEYS = Object.freeze(Object.keys(BASE_SETTINGS));

/**
 * Takes whatever the live room already publishes and fills in only the gaps,
 * so the panel opens on the room's real state rather than on a fixture.
 */
export function seedRecordingSettings(sourceParameters) {
  const source = sourceParameters && typeof sourceParameters === 'object' ? sourceParameters : {};
  return SETTING_KEYS.reduce((settings, key) => {
    const published = source[key];
    if (published !== undefined && published !== null
      && typeof published === typeof BASE_SETTINGS[key]) {
      settings[key] = published;
    }
    return settings;
  }, { ...BASE_SETTINGS });
}

export default function ClassroomRecordingBridge({
  sourceParameters = null,
  eventType = 'webinar',
  initialOpen = false,
  onClose,
}) {
  /**
   * Closed until asked for.
   *
   * This panel opened itself on page load: a full recording settings form —
   * media options, specific audios, specific videos, its own scrollbar — sitting
   * open on a page where nothing is recording and nobody had asked to record.
   * It read as a modal that had escaped rather than a feature, and it pushed the
   * actual class down the page.
   *
   * Recording is a deliberate act. The summary line stays visible; the form
   * appears when somebody wants it.
   */
  const [open, setOpen] = useState(initialOpen);
  const [settings, setSettings] = useState(() => seedRecordingSettings(sourceParameters));
  const [notice, setNotice] = useState(
    'These are MediaSFU’s own recording controls, restyled to match this page. Nothing here is recorded.'
  );

  const updateSetting = useCallback((key, value) => {
    setSettings((current) => (current[key] === value ? current : { ...current, [key]: value }));
  }, []);

  /**
   * The refusal. It never reaches the SDK: nothing is captured and no request
   * is sent. It answers with the exact selection so the controls above still
   * mean something, and says why the answer is no.
   */
  const refuseRecording = useCallback(({ parameters } = {}) => {
    setNotice(
      `Not started. In your own app this would record ${describeRecordingChoice(parameters || settings)}. `
      + 'Recording stays off here so nobody is captured without asking.'
    );
  }, [settings]);

  /** Confirming is real: it is only a choice, so it genuinely applies. */
  const applyRecordingChoice = useCallback(({ parameters } = {}) => {
    setNotice(
      `Saved for this class: ${describeRecordingChoice(parameters || settings)}. `
      + 'Start recording will still refuse — this page records nobody.'
    );
  }, [settings]);

  const parameters = useMemo(() => {
    const bag = {
      ...settings,
      eventType,
      // Suppresses the panel's own display-mismatch advice, whose colours are
      // hardcoded and would land black-on-dark here. It is also simply true:
      // this classroom shows the people who have media.
      meetingDisplayType: 'media',
      breakOutRoomStarted: false,
      breakOutRoomEnded: false,
      recordingVideoParticipantsFullRoomSupport: false,
      updateRecordingVideoType: (value) => updateSetting('recordingVideoType', value),
      updateRecordingDisplayType: (value) => updateSetting('recordingDisplayType', value),
      updateRecordingBackgroundColor: (value) => updateSetting('recordingBackgroundColor', value),
      updateRecordingNameTagsColor: (value) => updateSetting('recordingNameTagsColor', value),
      updateRecordingOrientationVideo: (value) => updateSetting('recordingOrientationVideo', value),
      updateRecordingNameTags: (value) => updateSetting('recordingNameTags', value),
      updateRecordingAddText: (value) => updateSetting('recordingAddText', value),
      updateRecordingCustomText: (value) => updateSetting('recordingCustomText', value),
      updateRecordingCustomTextPosition: (value) => updateSetting('recordingCustomTextPosition', value),
      updateRecordingCustomTextColor: (value) => updateSetting('recordingCustomTextColor', value),
      updateRecordingMediaOptions: (value) => updateSetting('recordingMediaOptions', value),
      updateRecordingAudioOptions: (value) => updateSetting('recordingAudioOptions', value),
      updateRecordingVideoOptions: (value) => updateSetting('recordingVideoOptions', value),
      updateRecordingAddHLS: (value) => updateSetting('recordingAddHLS', value),
    };
    // The panel calls this during its own render. The room's version
    // republishes the whole parameter set as a side effect, which would loop
    // straight back into this render; ours is a pure snapshot, so it cannot.
    bag.getUpdatedAllParams = () => bag;
    return bag;
  }, [settings, eventType, updateSetting]);

  return (
    <section className="classroom-recording" aria-labelledby="classroom-recording-title">
      <div className="classroom-recording__head">
        <div>
          <p>Imported from MediaSFU</p>
          <strong id="classroom-recording-title">Recording</strong>
        </div>
        <span className="classroom-recording__flag">Records nobody here</span>
        {/* Replacing the panel's header took its close button with it, so the
            header we render carries the control instead. */}
        <button
          type="button"
          className="classroom-recording__toggle"
          aria-expanded={open}
          onClick={() => setOpen((current) => {
            const next = !current;
            if (!next) onClose?.();
            return next;
          })}
        >
          {open ? 'Hide settings' : 'Show settings'}
        </button>
      </div>

      {open ? (
      <ModernRecordingModal
        isRecordingModalVisible={open}
        onClose={() => { setOpen(false); onClose?.(); }}
        // Honoured: the Modern component skips the overlay and its own
        // visibility check in this mode, which is why the panel is mounted
        // conditionally rather than hidden.
        renderMode="inline"
        isDarkMode
        parameters={parameters}
        confirmRecording={applyRecordingChoice}
        startRecording={refuseRecording}
        confirmButtonLabel="Save settings"
        startButtonLabel="Start recording"
        closeIconComponent={<span aria-hidden="true">&times;</span>}
        contentProps={inlineContentProps('classroom-recording__panel', { gap: 0 })}
        // The panel titles itself h2; inside this console that would jump a
        // heading level, so the header is ours and everything below it is not.
        renderHeader={() => null}
        headerDividerProps={{ style: { display: 'none' } }}
        bodyProps={{ className: 'classroom-recording__body', style: { gap: '.55rem' } }}
        panelsWrapperProps={{ className: 'classroom-recording__panels-wrapper' }}
        panelsScrollProps={{
          className: 'classroom-recording__panels-scroll',
          style: { maxHeight: '17rem', paddingRight: '.35rem' },
        }}
        panelsContainerProps={{ className: 'classroom-recording__panels', style: { gap: '.15rem' } }}
        panelsActionsDividerProps={{ style: { backgroundColor: 'rgba(148,163,184,.26)' } }}
        actionsWrapperProps={{
          className: 'classroom-recording__actions',
          style: { marginTop: '.55rem', gap: '.5rem' },
        }}
        confirmButtonProps={{
          className: 'classroom-recording__confirm-button',
          style: { margin: 0, background: 'none', color: 'inherit', fontSize: 'inherit', padding: 0 },
        }}
        startButtonProps={{
          className: 'classroom-recording__start-button',
          style: { margin: 0, background: 'none', color: 'inherit', fontSize: 'inherit', padding: 0 },
        }}
      />
      ) : null}

      {/* Not role="status": the page already has one, and a second status
          landmark broke an unrelated assertion the last time this was tried. */}
      <small data-testid="classroom-recording-notice">{notice}</small>
    </section>
  );
}
