import { create } from 'zustand';

/** A festival look the server switches on for a few days: splash colours, tagline, optional greeting. */
export type Season = { id: string; name: string; colors: string[]; tagline?: string; greeting?: string; icon?: string };

type State = { active: Season | null; set(s: Season | null): void };
export const useSeason = create<State>((set) => ({ active: null, set: (active) => set({ active }) }));
