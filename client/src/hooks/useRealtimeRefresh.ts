import { useEffect, useRef } from 'react';

/**
 * Subscribe to server invalidation events on the shared authenticated socket.
 * The dashboard always re-fetches authoritative data through the REST API;
 * Socket.IO only carries minimal IDs and status fields. A refresh button and
 * normal API calls remain available when the socket is disconnected.
 *
 * The socket module is loaded dynamically so tests that mock socketClient for
 * logout behaviour can still render dashboards without defining a socket.
 */
export function useRealtimeRefresh(events: readonly string[], refresh: () => void): void {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const eventKey = events.join('|');

  useEffect(() => {
    let cancelled = false;
    let removeListeners: (() => void) | null = null;
    const names = eventKey.split('|').filter(Boolean);

    void import('../services/socketClient')
      .then((module) => {
        if (cancelled) return;
        let connect: (() => unknown) | undefined;
        try {
          const candidate = (module as { connectSocket?: () => unknown }).connectSocket;
          if (typeof candidate === 'function') connect = candidate as () => unknown;
        } catch {
          return;
        }
        if (!connect) return;
        const socket = connect() as
          | { on?: (name: string, handler: () => void) => void; off?: (name: string, handler: () => void) => void }
          | null
          | undefined;
        if (!socket || typeof socket.on !== 'function') return;
        const handler = () => refreshRef.current();
        for (const name of names) socket.on(name, handler);
        // On reconnect, fetch again to recover events missed while offline.
        socket.on('connect', handler);
        removeListeners = () => {
          if (typeof socket.off !== 'function') return;
          for (const name of names) socket.off(name, handler);
          socket.off('connect', handler);
        };
      })
      .catch(() => {
        // Socket.IO is optional; API refresh still works.
      });

    return () => {
      cancelled = true;
      removeListeners?.();
    };
  }, [eventKey]);
}
