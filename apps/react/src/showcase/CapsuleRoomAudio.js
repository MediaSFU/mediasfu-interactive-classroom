import React, { useState } from 'react';
import { AudioGrid } from 'mediasfu-reactjs';
import { Volume2, VolumeX } from 'lucide-react';
import './CapsuleRoomAudio.css';

/**
 * The room's voices, and a way to silence them.
 *
 * Every capsule that put people on screen rendered their *video* and nothing
 * else. `audioOnlyStreams` — the SDK's list of audio elements to attach — was
 * never mounted anywhere, so a control room full of contributors was completely
 * silent: cameras moved, nobody could be heard, and there was nothing on the
 * page to suggest the sound had been left out rather than broken.
 *
 * This is deliberately a component rather than a snippet copied into each
 * surface: an audio element that is not attached produces silence, and silence
 * is the one failure that looks identical to working software.
 *
 * The mute control hides the grid rather than muting the elements one by one.
 * Unmounting stops playback for every stream at once, including ones that
 * arrive while muted — a per-element mute has to be reapplied to each new
 * arrival, and missing one is how "mute all" becomes "mute most".
 */
export default function CapsuleRoomAudio({
  parameters,
  label = 'Room audio',
  className = '',
  showControl = true,
  excludeParticipantName = '',
  includeParticipantNames = null,
}) {
  const [muted, setMuted] = useState(false);

  // The SDK appends to this array in place when somebody enables a microphone
  // later. Filtering on every render is intentionally cheap and avoids a stale
  // memo whose dependency retains the same array identity.
  const list = parameters?.audioOnlyStreams;
  const excluded = String(excludeParticipantName || '').trim().toLowerCase();
  const included = Array.isArray(includeParticipantNames)
    ? new Set(includeParticipantNames.map((name) => String(name || '').trim().toLowerCase()).filter(Boolean))
    : null;
  const streams = !Array.isArray(list) ? [] : list.filter((element) => {
    if (!element) return false;
    const props = element?.props || {};
    const participant = props.participant || props.participantData || props.user || props.memberInfo || {};
    const name = props.name || props.participantName || props.member || props.label
      || props.miniAudioProps?.name
      || participant.name || participant.displayName || participant.userName || '';
    const normalized = String(name).trim().toLowerCase();
    if (excluded && normalized === excluded) return false;
    // `[]` intentionally means silence. A programme viewer must not hear the
    // green room before the first cut, and must not keep hearing an off-air
    // contributor after a cut simply because their prepared audio stays
    // mounted in the room bag.
    return included === null || included.has(normalized);
  });

  // Nothing to play and nothing to offer: an always-visible mute button for a
  // silent room is a control that does nothing, which teaches people the
  // control is broken.
  if (!streams.length) return null;

  return (
    <div className={`capsule-room-audio ${className}`.trim()} data-testid="capsule-room-audio" data-muted={muted ? 'true' : 'false'}>
      {showControl ? (
        <button
          type="button"
          className="capsule-room-audio__toggle"
          aria-pressed={muted}
          data-testid="capsule-room-audio-toggle"
          onClick={() => setMuted((value) => !value)}
        >
          {muted ? <VolumeX size={13} aria-hidden="true" /> : <Volume2 size={13} aria-hidden="true" />}
          <span>{muted ? 'Sound off' : 'Sound on'}</span>
          <small>{streams.length === 1 ? '1 voice' : `${streams.length} voices`}</small>
        </button>
      ) : null}
      {/* Kept out of the accessibility tree when silenced, so a screen reader is
          not told about audio the listener has switched off. */}
      {muted ? null : (
        <div className="capsule-room-audio__grid" aria-label={label}>
          <AudioGrid componentsToRender={streams} />
        </div>
      )}
    </div>
  );
}
