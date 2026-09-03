import React from 'react';
import { getCurrentParams, ModernBackgroundModal } from 'mediasfu-reactjs';
import { inlineContentProps } from './sdkInlinePanel';

function currentBackgroundParameters(parameters) {
  try { return getCurrentParams({ parameters }) || parameters || {}; } catch (_) { return parameters || {}; }
}

/**
 * Preview is local; save replaces the outbound producer. Treat the background
 * as live only when the fresh room bag confirms that producer transition.
 */
export async function waitForClassroomBackgroundCommit({
  parameters,
  initialProducerTrackId,
  initialVideoTrackId,
  expectedApplied,
  timeoutMs = 6000,
  pollMs = 80,
  signal,
} = {}) {
  const started = Date.now();
  while (!signal?.aborted && Date.now() - started <= timeoutMs) {
    const current = currentBackgroundParameters(parameters);
    const producer = current.videoProducer;
    const producerTrackId = current.videoProducer?.track?.id || '';
    const videoTrackId = current.videoParams?.track?.id || '';
    const appliedMatches = current.appliedBackground === expectedApplied;
    const outboundChanged = Boolean(producerTrackId)
      && (producerTrackId !== (initialProducerTrackId || '')
        || videoTrackId !== (initialVideoTrackId || ''));
    const virtualTrackId = current.virtualStream?.getVideoTracks?.()[0]?.id;
    const targetMatches = expectedApplied
      ? Boolean(virtualTrackId) && producerTrackId === virtualTrackId
      : producerTrackId === current.localStreamVideo?.getVideoTracks?.()[0]?.id || outboundChanged;
    if (current.videoAlreadyOn === true && producer?.closed !== true
      && producer?.track?.readyState === 'live' && appliedMatches && targetMatches
      && (!videoTrackId || producerTrackId === videoTrackId)) return true;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return false;
}

/** One consent-bound MediaSFU background picker for teacher and learner. */
export default function ClassroomBackgroundControl({
  parameters,
  safeParameters = parameters,
  compact = false,
  triggerLabel = 'Choose a camera background',
} = {}) {
  const room = currentBackgroundParameters(safeParameters || parameters);
  const visible = room.isBackgroundModalVisible === true;
  const updateVisibility = typeof room.updateIsBackgroundModalVisible === 'function'
    ? room.updateIsBackgroundModalVisible
    : () => {};
  const canOpen = typeof room.updateIsBackgroundModalVisible === 'function';

  return (
    <div className={`classroom-background-control${compact ? ' is-compact' : ''}`} data-testid="classroom-background-control"
      data-background-visible={String(visible)}
      data-background-published-visible={String(parameters?.isBackgroundModalVisible === true)}
      data-background-updater-ready={String(typeof room.updateIsBackgroundModalVisible === 'function')}>
      {!visible && canOpen ? <button type="button" className="bridge-panel__defer" onClick={() => updateVisibility(true)}>
        {triggerLabel}
      </button> : null}
      {visible && !room.videoAlreadyOn ? <p className="bridge-panel__hint">
        Preview uses your camera locally. Save your background, then close the picker.
        The saved background is restored when you turn your camera on.
      </p> : null}
      {/* Keep the SDK modal mounted for camera restart and background
          restoration, exactly as ModernMediasfuGeneric does. */}
      {canOpen ? <ModernBackgroundModal
        isVisible={visible}
        onClose={() => updateVisibility(false)}
        parameters={room}
        renderMode="inline"
        isDarkMode
        contentProps={inlineContentProps('bridge-panel__content')}
        bodyProps={{ className: 'bridge-panel__body' }}
        closeButtonProps={{ 'aria-label': 'Close background settings' }}
        defaultImagesContainerProps={{ className: 'bridge-panel__thumbs' }}
        uploadWrapperProps={{ className: 'bridge-panel__upload' }}
        uploadInputProps={{ className: 'bridge-panel__input' }}
        buttonsWrapperProps={{ className: 'bridge-panel__actions' }}
        applyButtonProps={{ className: 'bridge-panel__button is-primary' }}
        saveButtonProps={{ className: 'bridge-panel__button' }}
        applyButtonLabel="Preview background"
        applyButtonAppliedLabel="Preview updated"
        saveButtonLabel={room.videoAlreadyOn ? 'Apply to live camera' : 'Save for camera start'}
        uploadLabel="Use a picture of your own"
      /> : null}
    </div>
  );
}
