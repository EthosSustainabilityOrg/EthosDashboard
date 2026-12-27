'use client';

import { useEffect, useEffectEvent } from 'react';

/**
 * Runs `refetch` when the user comes back to this tab or window. Switching tabs fires
 * both events, so a refetch already under way is not started twice.
 */
export function useRefetchOnFocus(refetch: () => Promise<void>, enabled = true) {
  const onReturn = useEffectEvent(refetch);

  useEffect(() => {
    if (!enabled) return;
    let running = false;

    async function handleReturn() {
      if (running || document.visibilityState !== 'visible') return;
      running = true;
      try {
        await onReturn();
      } finally {
        running = false;
      }
    }

    const listener = () => void handleReturn();
    window.addEventListener('focus', listener);
    document.addEventListener('visibilitychange', listener);
    return () => {
      window.removeEventListener('focus', listener);
      document.removeEventListener('visibilitychange', listener);
    };
  }, [enabled]);
}
