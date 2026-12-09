import { useEffect, useRef, useState } from 'react';
import type { MapPerson } from './types';

const DURATION = 900;

/** Glides markers between fixes instead of jumping. */
export function useSmooth(people: MapPerson[]): MapPerson[] {
  const [shown, setShown] = useState(people);
  const from = useRef(new Map<string, { lat: number; lng: number }>());

  useEffect(() => {
    const start = Date.now();
    const origin = new Map(from.current);
    let frame = 0;
    const step = () => {
      const k = Math.min(1, (Date.now() - start) / DURATION);
      const e = 1 - (1 - k) ** 3;
      const next = people.map((p) => {
        const o = origin.get(p.id);
        // do not animate across town: that is a jump, not movement
        const far = !o || Math.abs(o.lat - p.lat) + Math.abs(o.lng - p.lng) > 0.05;
        const lat = far ? p.lat : o.lat + (p.lat - o.lat) * e;
        const lng = far ? p.lng : o.lng + (p.lng - o.lng) * e;
        from.current.set(p.id, { lat, lng });
        return { ...p, lat, lng };
      });
      setShown(next);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(frame);
  }, [people]);

  return shown;
}
