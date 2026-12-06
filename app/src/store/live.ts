import { create } from 'zustand';
import type { Point } from '@/types';

type LiveState = {
  positions: Record<string, Point>; // latest live position per user id
  online: Record<string, boolean>;
  setPosition(uid: string, p: Point): void;
  setOnline(uid: string, v: boolean): void;
};

export const useLive = create<LiveState>((set) => ({
  positions: {},
  online: {},
  setPosition: (uid, p) => set((s) => ({ positions: { ...s.positions, [uid]: p } })),
  setOnline: (uid, v) => set((s) => ({ online: { ...s.online, [uid]: v } })),
}));
