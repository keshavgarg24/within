import { useCallback, useEffect, useRef, useState } from 'react';
import { cacheTicket, readCache, writeCache } from '@/lib/cache';

/** Small fetch-state helper: loads on mount / when deps change, exposes refetch for pull-to-refresh and live updates. */
export function useQuery<T>(fn: () => Promise<T>, deps: unknown[] = [], cacheKey?: string) {
  // with a cache key the last answer shows at once (and when there is no network)
  const [data, setData] = useState<T | undefined>(() => (cacheKey ? readCache<T>(cacheKey) : undefined));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const keyRef = useRef(cacheKey);
  keyRef.current = cacheKey;

  const run = useCallback(async () => {
    try {
      const ticket = cacheTicket();
      const v = await fnRef.current();
      if (alive.current) {
        setData(v);
        setError(null);
        if (keyRef.current) writeCache(keyRef.current, v, ticket);
      }
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    setLoading(true);
    if (cacheKey) setData(readCache<T>(cacheKey));
    run();
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, loading, refetch: run, setData };
}
