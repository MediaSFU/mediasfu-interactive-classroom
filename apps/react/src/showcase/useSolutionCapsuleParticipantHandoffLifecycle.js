import { useEffect, useRef, useState } from 'react';

function sameEntry(entry, input) {
  return entry
    && entry.reference === input.reference
    && entry.pack === input.pack
    && entry.as === input.as
    && entry.retryKey === input.retryKey
    && entry.handoffFactory === input.handoffFactory
    && entry.fetchImpl === input.fetchImpl
    && entry.onHistoryClean === input.onHistoryClean;
}

function disposeEntry(entry, handoffRef) {
  if (!entry) return;
  if (entry.disposeTimer) clearTimeout(entry.disposeTimer);
  entry.disposeTimer = null;
  entry.handoff.dispose?.();
  if (handoffRef.current === entry.handoff) handoffRef.current = null;
}

/**
 * One-time references must survive React StrictMode's setup-cleanup-setup
 * replay. The same handoff and redemption promise are retained through the
 * immediate replay; a real unmount or explicit retry disposes the closure.
 */
export function useSolutionCapsuleParticipantHandoffLifecycle({
  routeContext,
  expectedPack,
  handoffFactory,
  fetchImpl,
  onHistoryClean,
  retryKey,
  handoffRef,
  onStart,
  onRedeemed,
  onFailure,
}) {
  const [handoff, setHandoff] = useState(null);
  const entryRef = useRef(null);
  const reference = routeContext?.reference;
  const pack = routeContext?.pack;
  const as = routeContext?.as;

  useEffect(() => {
    let active = true;
    const input = { reference, pack, as, retryKey, handoffFactory, fetchImpl, onHistoryClean };
    if (expectedPack && pack !== expectedPack) {
      onFailure?.();
      return () => { active = false; };
    }
    let entry = entryRef.current;
    if (sameEntry(entry, input)) {
      if (entry.disposeTimer) clearTimeout(entry.disposeTimer);
      entry.disposeTimer = null;
    } else {
      disposeEntry(entry, handoffRef);
      try {
        const nextHandoff = handoffFactory({ routeContext: { reference, pack, ...(as ? { as } : {}) }, ...(fetchImpl ? { fetchImpl } : {}), onHistoryClean });
        entry = { ...input, handoff: nextHandoff, redeemPromise: null, disposeTimer: null };
        entry.redeemPromise = Promise.resolve().then(() => nextHandoff.redeem());
        entryRef.current = entry;
        handoffRef.current = nextHandoff;
      } catch (_) {
        entryRef.current = null;
        handoffRef.current = null;
        onFailure?.();
        return () => { active = false; };
      }
    }
    setHandoff(entry.handoff);
    onStart?.();
    entry.redeemPromise.then((result) => {
      if (!active || entryRef.current !== entry) return;
      if (result?.success === true && typeof result.data?.roomName === 'string' && result.data.roomName) onRedeemed?.(result, entry.handoff);
      else onFailure?.(result);
    }).catch(() => { if (active && entryRef.current === entry) onFailure?.(); });
    return () => {
      active = false;
      entry.disposeTimer = setTimeout(() => {
        if (entryRef.current !== entry) return;
        disposeEntry(entry, handoffRef);
        if (entryRef.current === entry) entryRef.current = null;
      }, 0);
    };
  }, [as, expectedPack, fetchImpl, handoffFactory, handoffRef, onFailure, onHistoryClean, onRedeemed, onStart, pack, reference, retryKey]);

  return handoff;
}
