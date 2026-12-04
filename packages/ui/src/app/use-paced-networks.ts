import { type NetworkRegistry, useNetworks } from '@marmotter/client';
import { useEffect, useState } from 'react';

/**
 * How long network traffic may wait before it reaches the screen: one frame.
 */
export const NETWORK_RENDER_INTERVAL_MS = 16;

/**
 * The network registry, re-rendered at most once a frame for traffic.
 *
 * Every line from every network — a keepalive `PING`, a line nobody is looking
 * at, the `PONG` that answers it — publishes new state, and the shell reads the
 * whole registry, so each one was a render of the entire window. A busy channel
 * or a netsplit is hundreds of lines a second, which is hundreds of renders of a
 * window that can only show sixty frames.
 *
 * So traffic is coalesced: the store itself stays exact and synchronous for
 * everything that reads it directly, and the window catches up with its latest
 * state at most once per frame. Nothing is lost by skipping the states between
 * — each is cumulative, and the unread and notification tracking already reads
 * everything that arrived since it last looked. What the person does — adding a
 * network, choosing a conversation — is shown at once, because a click has to
 * answer in the frame it was made in.
 *
 * A timer rather than `requestAnimationFrame`: animation frames stop in a
 * window that is hidden or minimised, and that is when notifications and logs
 * still have to keep up.
 */
export function usePacedNetworks(): NetworkRegistry {
  const [snapshot, setSnapshot] = useState(() => useNetworks.getState());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = (): void => {
      timer = undefined;
      setSnapshot(useNetworks.getState());
    };

    const stop = useNetworks.subscribe((next, previous) => {
      if (next.profiles !== previous.profiles || next.selection !== previous.selection) {
        clearTimeout(timer);
        flush();
        return;
      }
      timer ??= setTimeout(flush, NETWORK_RENDER_INTERVAL_MS);
    });

    // Anything that changed between the first render and subscribing.
    setSnapshot(useNetworks.getState());

    return () => {
      stop();
      clearTimeout(timer);
    };
  }, []);

  return snapshot;
}
