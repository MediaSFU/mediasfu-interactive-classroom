// Pure recipe helpers shared by custom, headless showcases.
// No widget broker imports belong in this module. The SDK receives these
// options while the showcase owns all rendering and lifecycle presentation.

export const RECIPE_ROLES = Object.freeze({
  HOST: 'host',
  PARTICIPANT: 'participant',
});

export function normalizeRecipeRole(role) {
  return role === RECIPE_ROLES.HOST
    ? RECIPE_ROLES.HOST
    : RECIPE_ROLES.PARTICIPANT;
}

export function recipeRoleCanManageMedia(role) {
  return normalizeRecipeRole(role) === RECIPE_ROLES.HOST;
}

export function buildSolutionRoomJoinOptions({
  action = 'create',
  userName = 'Guest',
  durationMinutes = 15,
  capacity = 4,
  eventType = 'webinar',
  meetingID = '',
  secureCode = '',
} = {}) {
  // Participant invitations may carry an authority-assigned display name.
  // Preserve its spaces exactly enough for the join proxy to compare the
  // submitted identity with that assignment. Collapsing "HLS Viewer" to
  // "HLSViewer" made an otherwise valid, already-redeemed invitation fail at
  // the final room join. Host creation retains the SDK's compact legacy name.
  const safeName = action === 'join'
    ? String(userName).trim().replace(/[^a-zA-Z0-9 ]/g, '').replace(/\s+/g, ' ').slice(0, 24) || 'Guest'
    : String(userName).replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'Guest';
  if (action === 'join') {
    return {
      action: 'join',
      meetingID,
      userName: safeName,
      ...(secureCode ? { secureCode } : {}),
    };
  }
  return {
    action: 'create',
    userName: safeName,
    duration: durationMinutes,
    capacity,
    eventType,
  };
}

export function solutionRecipeJoinOptions({
  role,
  roomName,
  userName,
  secureCode = '',
  capacity = 4,
  durationMinutes = 15,
  eventType = 'conference',
} = {}) {
  const normalizedRole = normalizeRecipeRole(role);
  return normalizedRole === RECIPE_ROLES.PARTICIPANT
    ? buildSolutionRoomJoinOptions({ action: 'join', meetingID: roomName, userName, secureCode })
    : buildSolutionRoomJoinOptions({
      action: 'create',
      userName,
      capacity,
      durationMinutes,
      eventType,
    });
}

export function solutionRecipeActionState({
  status,
  role = RECIPE_ROLES.HOST,
  controlsReady,
  mediaReady = controlsReady,
  chatReady = controlsReady,
  action,
  /**
   * Whether the **room** permits this non-host to publish their own microphone
   * and camera — read from the room's `audioSetting`/`videoSetting`, not from a
   * local preference. Defaults to false so every existing caller keeps the
   * host-only behaviour it already had.
   */
  selfMediaAllowed = false,
}) {
  if (status !== 'ready') {
    return Object.freeze({ enabled: false, reason: 'Join a room before using this action.' });
  }
  if (!controlsReady) {
    return Object.freeze({ enabled: false, reason: 'Room controls are still connecting.' });
  }
  if (action === 'message.send') {
    return chatReady
      ? Object.freeze({ enabled: true, reason: '' })
      : Object.freeze({ enabled: false, reason: 'Chat is still connecting.' });
  }
  if (!['media.microphone.toggle', 'media.camera.toggle', 'media.screen.toggle'].includes(action)) {
    return Object.freeze({ enabled: false, reason: 'This action is not approved by the recipe.' });
  }
  if (!recipeRoleCanManageMedia(role)) {
    // "Bidders may produce media" is meaningless if only the host has controls.
    // A non-host may drive their *own* microphone and camera when the room says
    // so — and only then, because the SFU enforces the same setting and a button
    // the room will refuse is worse than no button.
    //
    // Screen share stays host-only regardless: it takes over the whole stage,
    // which is a moderation decision rather than a self-media one.
    const ownMedia = action === 'media.microphone.toggle' || action === 'media.camera.toggle';
    if (!ownMedia) {
      return Object.freeze({ enabled: false, reason: 'Only the room host can share a screen.' });
    }
    if (!selfMediaAllowed) {
      // Capsule-neutral wording on purpose: this module is shared, and an
      // auction's "bidders" is a classroom's "learners" and a broadcast's
      // "contributors".
      return Object.freeze({ enabled: false, reason: 'The room does not allow participants to turn on media.' });
    }
  }
  return mediaReady
    ? Object.freeze({ enabled: true, reason: '' })
    : Object.freeze({ enabled: false, reason: 'Media controls are still connecting.' });
}

export const solutionMediaActionState = solutionRecipeActionState;
