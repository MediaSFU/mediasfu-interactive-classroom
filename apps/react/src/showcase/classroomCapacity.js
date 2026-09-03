/**
 * The public classroom is deliberately small: one teacher and five learners.
 * Room admission, visible media and collaborative feature limits all derive
 * from these values so one subsystem cannot admit somebody another rejects.
 */
export const CLASSROOM_ROOM_CAPACITY = 6;
export const CLASSROOM_LEARNER_CAPACITY = CLASSROOM_ROOM_CAPACITY - 1;
// Media pagination and whiteboard admission are deliberately separate. The
// room must subscribe to all six cameras, while the public board stays bounded
// to the teacher and one explicitly selected learner.
export const CLASSROOM_MEDIA_PAGE_LIMIT = CLASSROOM_ROOM_CAPACITY;
export const CLASSROOM_WHITEBOARD_CAPACITY = 2;
export const CLASSROOM_WHITEBOARD_LEARNER_CAPACITY = CLASSROOM_WHITEBOARD_CAPACITY - 1;

/** Keep the showcase board at its reviewed public collaboration limit even
 * when the room's independent media page is larger. A narrower server-provided
 * whiteboardLimit remains authoritative for legacy/restricted rooms. */
export function effectiveClassroomItemPageLimit(parameters = {}) {
  const values = [CLASSROOM_WHITEBOARD_CAPACITY, parameters.whiteboardLimit]
    .map(Number)
    .filter((value) => Number.isFinite(value) && value > 0)
    .map((value) => Math.trunc(value));
  return values.length ? Math.min(...values) : CLASSROOM_WHITEBOARD_CAPACITY;
}
