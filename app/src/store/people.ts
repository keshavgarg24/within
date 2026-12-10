import { create } from 'zustand';
import { api } from '@/lib/api';
import { cacheTicket, readCache, writeCache } from '@/lib/cache';
import type { Circle, Friend, Member, Person } from '@/types';

type PeopleState = {
  byId: Record<string, Person>;
  load(): Promise<void>;
  name(id: string): string;
};

/** Everyone I share a circle with, plus friends: used to put names and faces on chats and messages. */
export const usePeople = create<PeopleState>((set, get) => ({
  byId: {},
  async load() {
    if (!Object.keys(get().byId).length) set({ byId: readCache<Record<string, Person>>('people') ?? {} });
    const ticket = cacheTicket();
    const byId: Record<string, Person> = {};
    try {
      const circles = await api.get<Circle[]>('/v1/circles');
      const lists = await Promise.all(circles.map((c) => api.get<Member[]>(`/v1/circles/${c.id}/members`).catch(() => [] as Member[])));
      lists.flat().forEach((m) => (byId[m.user.id] = { id: m.user.id, username: m.user.username, display_name: m.user.display_name, avatar_key: m.user.avatar_key, status: m.user.status }));
      const friends = await api.get<Friend[]>('/v1/friends').catch(() => [] as Friend[]);
      friends.forEach((f) => (byId[f.id] = { id: f.id, username: f.username, display_name: f.display_name, avatar_key: f.avatar_key }));
    } catch {
      /* keep what we have */
    }
    set({ byId: { ...get().byId, ...byId } });
    if (Object.keys(byId).length) writeCache('people', get().byId, ticket);
  },
  name: (id) => get().byId[id]?.display_name ?? 'Someone',
}));
