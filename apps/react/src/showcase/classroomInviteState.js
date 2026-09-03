import { getMediaReadiness } from './capsuleMediaReadiness';

export const CLASSROOM_INVITE_TIMEOUT_MS = 20000;

export function readClassroomInviteReadiness(parameters = {}) {
  // Reading readiness must not publish another SDK parameter update.
  let live = parameters;
  try { live = parameters.getCurrentParams?.() || parameters; } catch (_) { /* keep the last publication */ }
  return getMediaReadiness(live);
}

/** Only allowlisted, actionable text reaches the UI, never a raw server error. */
export function classroomInviteFailure(code) {
  switch (code) {
    case 'ROOM_NOT_READY':
      return 'The room is not ready to issue links yet. Wait a moment, then retry; you do not need to restart the class.';
    case 'INVITE_REQUEST_PENDING':
      return 'Another learner link is still being created. Wait for it to finish before trying again.';
    case 'ROOM_CLIENT_CLEARED':
    case 'ROOM_CLIENT_ENDED':
      return 'This class has ended. Start a new class to invite learners.';
    case 'INVITE_TIMEOUT':
      return 'The link request took too long. No link has been confirmed. Check your connection, then retry.';
    default:
      return 'The learner link could not be confirmed. Check your connection, then retry. Your class is still open.';
  }
}
