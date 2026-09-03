import { useEffect, useRef } from 'react';
import { generatePageContent, getCurrentParams } from 'mediasfu-reactjs';

/** Select a render page only after the room engine has accepted membership. */
export function classroomAssignedPage(parameters = {}) {
  const live = getCurrentParams({ parameters }) || parameters;
  if (!live.breakOutRoomStarted || live.breakOutRoomEnded) return null;
  const rooms = live.breakoutRooms;
  const pages = live.paginatedStreams;
  const offset = live.mainRoomsLength;
  if (!Array.isArray(rooms) || !Array.isArray(pages)
    || !Number.isInteger(offset) || offset < 1) return null;
  const host = String(live.islevel) === '2';
  const room = host ? live.hostNewRoom : live.memberRoom;
  if (!Number.isInteger(room) || room < -1 || room >= rooms.length) return null;
  if (!host) {
    // Do not follow a host's visit or guess membership from a displayed tile.
    const assigned = rooms.findIndex(group => Array.isArray(group)
      && group.some(person => person?.name === live.member));
    if (assigned !== room) return null;
  }
  const page = room < 0 ? 0 : offset + room;
  if (!Array.isArray(pages[page])) return null;
  return { live, page, room };
}

/**
 * A page can be selected before its consumer arrives. In that case
 * `currentUserPage` already equals the target, but the first decoded consumer
 * is still paused. The normal SDK pagination path resumes it when invoked after
 * the consumer exists; the custom classroom must make that same retry once the
 * page's transport appears, without blindly re-running pagination forever.
 */
export function classroomBreakoutPageNeedsResume(target) {
  const pageEntries = Array.isArray(target?.live?.paginatedStreams?.[target.page])
    ? target.live.paginatedStreams[target.page] : [];
  const producerIds = new Set(pageEntries.map((entry) => String(
    entry?.producerId || entry?.videoID || entry?.participant?.videoID || '',
  ).trim()).filter(Boolean));
  if (!producerIds.size) return false;
  return (Array.isArray(target.live.consumerTransports) ? target.live.consumerTransports : [])
    .some((entry) => producerIds.has(String(entry?.producerId || '').trim())
      && entry?.consumer?.kind === 'video'
      && entry.consumer.paused === true
      && entry.consumer.track?.readyState !== 'ended');
}

export async function syncClassroomBreakoutPage(parameters = {}) {
  const target = classroomAssignedPage(parameters);
  if (!target || (Number(target.live.currentUserPage) === target.page
    && !classroomBreakoutPageNeedsResume(target))) return false;
  // This is the SDK's normal pagination action, not a consumer or membership
  // override. Its display path owns pause/resume and the normal grid updates.
  await generatePageContent({
    page: target.page, parameters: target.live,
    breakRoom: target.room, inBreakRoom: target.room >= 0,
  });
  return true;
}

/** One owner per custom classroom. Never mount alongside returned-UI paging. */
export function useClassroomBreakoutPage(parameters, enabled) {
  const latest = useRef(parameters);
  latest.current = parameters;
  const inFlight = useRef(false);
  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    const sync = async () => {
      if (cancelled || inFlight.current) return;
      inFlight.current = true;
      try { await syncClassroomBreakoutPage(latest.current); }
      finally { inFlight.current = false; }
    };
    // Poll only the pure room snapshot. Most ticks do nothing; a page change is
    // submitted once because the SDK updates currentUserPage synchronously.
    void sync();
    const timer = setInterval(() => { void sync(); }, 400);
    return () => { cancelled = true; clearInterval(timer); };
  }, [enabled]);
}
