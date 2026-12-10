import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { api } from '@/lib/api';
import { realtime } from '@/lib/realtime';
import { useLive } from '@/store/live';
import { useUi } from '@/store/ui';
import type { Circle, Member, Place, Point } from '@/types';
import { useQuery } from './useQuery';

/** The selected circle with its members (live positions merged in) and saved places. */
export function useCircle() {
  const circleId = useUi((s) => s.circleId);
  const circles = useQuery(() => api.get<Circle[]>('/v1/circles'), [], 'circles');
  const circle = circles.data?.find((c) => c.id === circleId) ?? circles.data?.[0];
  const id = circle?.id;
  const members = useQuery(() => (id ? api.get<Member[]>(`/v1/circles/${id}/members`) : Promise.resolve([] as Member[])), [id], id ? `members-${id}` : undefined);
  const places = useQuery(() => (id ? api.get<Place[]>(`/v1/circles/${id}/places`) : Promise.resolve([] as Place[])), [id], id ? `places-${id}` : undefined);
  const positions = useLive((s) => s.positions);
  const online = useLive((s) => s.online);

  const refetch = useCallback(async () => {
    await Promise.all([circles.refetch(), members.refetch(), places.refetch()]);
  }, [circles.refetch, members.refetch, places.refetch]);

  const latest = useRef(refetch);
  latest.current = refetch;
  useEffect(() => {
    const go = () => void latest.current();
    const offs = ['open', 'sharing', 'member_left', 'places', 'event'].map((t) => realtime.on(t, go));
    const timer = setInterval(go, 60_000); // "here since" and presence stay honest
    return () => {
      offs.forEach((f) => f());
      clearInterval(timer);
    };
  }, []);
  useFocusEffect(useCallback(() => void latest.current(), []));

  const live = useMemo(
    () =>
      (members.data ?? []).map((m) => {
        const p: Point | undefined = positions[m.user.id];
        // a bubble must keep showing the area, never the raw live fix
        const hidden = m.bubble || !m.sharing || !p || (m.location && new Date(m.location.ts) >= new Date(p.ts));
        return { ...m, location: hidden ? m.location : p, online: online[m.user.id] ?? m.online };
      }),
    [members.data, positions, online],
  );

  return { circles: circles.data, circle, members: live, places: places.data ?? [], loading: circles.loading || members.loading, refetch };
}
