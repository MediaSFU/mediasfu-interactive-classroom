import { getCurrentParams, getMediaPermissions } from 'mediasfu-reactjs';

/**
 * What this person may turn on, phrased for the person — not for us.
 *
 * MediaSFU decides whether a control is allowed inside `clickAudio` /
 * `clickVideo`, which return nothing and report a refusal through `showAlert`.
 * A surface that just renders a toggle therefore finds out it was blocked only
 * *after* the press, and the button reads as broken. `getMediaPermissions`
 * evaluates the same gates up front — audio-only rooms, recording locks, host
 * restrictions, focus mode, and the room policy — so a control can be disabled
 * with a reason, or relabelled, before anybody touches it.
 *
 * Kept here rather than in any one capsule's feature file because every guest
 * surface needs it: a contributor, a learner and a bidder all press the same
 * two buttons under the same rules.
 */

/** Read permissions from a possibly-stale parameter bag. Never throws. */
export function readMediaPermissions(parameters) {
  if (!parameters) return null;
  try {
    return getMediaPermissions({ parameters: getCurrentParams({ parameters }) });
  } catch (_) {
    return null;
  }
}

/**
 * Turn one permission into what its button should say and whether it works.
 *
 * Three states, and the middle one is the one worth getting right: when the
 * room is set to 'approval' the control is **not** disabled — pressing it
 * raises a request to the host. Greying it out there would hide the entire
 * feature from the person it exists for. The SDK reports that case as
 * `needsApproval` with `allowed: true`, which is exactly this distinction.
 */
export function describeMediaControl(permission, kind) {
  const noun = kind === 'audio' ? 'microphone' : 'camera';
  if (!permission) return { disabled: false, label: '', hint: '' };
  if (!permission.allowed) {
    return { disabled: true, label: `${noun} unavailable`, hint: permission.reason };
  }
  if (permission.needsApproval) {
    return {
      disabled: false,
      label: `Ask to turn ${noun} on`,
      hint: 'The host will get your request and can say yes.',
    };
  }
  return { disabled: false, label: '', hint: '' };
}
