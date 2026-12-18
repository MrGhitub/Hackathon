import { useEffect, useRef, useState } from 'react';
import type { MkEvent } from '@mokengeli/shared';
import { API_URL, api } from '../api';

/** Flux SSE + rechargement initial. `tick` change à chaque événement (pour rafraîchir le reste). */
export function useStream() {
  const [events, setEvents] = useState<MkEvent[]>([]);
  const [online, setOnline] = useState(false);
  const [tick, setTick] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let es: EventSource | undefined;
    let retry: number | undefined;
    const connect = () => {
      api.events().then((e) => setEvents(e)).catch(() => undefined);
      es = new EventSource(`${API_URL}/stream`);
      es.onopen = () => { setOnline(true); setTick((t) => t + 1); };
      es.onmessage = (m) => {
        const ev: MkEvent = JSON.parse(m.data);
        setEvents((prev) => (ev.payload?.reset ? [ev] : [ev, ...prev].slice(0, 200)));
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setTick((t) => t + 1), 400);
      };
      es.onerror = () => { setOnline(false); es?.close(); retry = window.setTimeout(connect, 2000); };
    };
    connect();
    return () => { es?.close(); window.clearTimeout(retry); };
  }, []);

  return { events, online, tick };
}
