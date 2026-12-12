import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

export type Trail = { id: string; points: [number, number][] }; // [lat, lng]
type Who = { id: string; speed: number; ts?: string };

const MOVING = 2; // metres per second, about a brisk walk
const WINDOW = 25 * 60_000;

/**
 * The path of everyone who is moving right now, drawn on the home map as they go. Someone who stops loses their line a
 * minute later. Only points the person has shared with you are returned by the server, so this shows nothing more than
 * their dot already does.
 */
export function useTrails(people: Who[]): Trail[] {
  const [trails, setTrails] = useState<Record<string, [number, number][]>>({});
  const stopped = useRef<Record<string, number>>({});
  const key = people.map((p) => `${p.id}:${p.speed >= MOVING ? 1 : 0}`).join(',');

  useEffect(() => {
    const moving = people.filter((p) => p.speed >= MOVING && (!p.ts || Date.now() - Date.parse(p.ts) < 3 * 60_000));
    const still = people.filter((p) => !moving.includes(p));
    const now = Date.now();
    moving.forEach((p) => delete stopped.current[p.id]);
    still.forEach((p) => { stopped.current[p.id] ??= now; });
    setTrails((cur) => {
      const next = { ...cur };
      for (const p of still) if (now - (stopped.current[p.id] ?? now) > 60_000) delete next[p.id];
      return next;
    });
    if (!moving.length) return;
    let alive = true;
    const load = () =>
      moving.slice(0, 8).forEach((p) =>
        api.get<{ lat: number; lng: number }[]>(`/v1/users/${p.id}/history?from=${encodeURIComponent(new Date(Date.now() - WINDOW).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`)
          .then((pts) => {
            if (!alive || pts.length < 2) return;
            const step = Math.max(1, Math.floor(pts.length / 120));
            const line = pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map((x) => [x.lat, x.lng] as [number, number]);
            setTrails((cur) => ({ ...cur, [p.id]: line }));
          })
          .catch(() => {}),
      );
    load();
    const t = setInterval(load, 25_000);
    return () => { alive = false; clearInterval(t); };
  }, [key]);

  return Object.entries(trails).map(([id, points]) => ({ id, points }));
}
