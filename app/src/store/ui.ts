import { create } from 'zustand';
import type { MapType } from '@/components/map/types';

type UiState = {
  activeRoom: string | null; // chat currently on screen (no banner for it)
  circleId: string | null; // circle shown across Circles, Driving and Safety
  unread: number; // unread in-app notifications
  mapType: MapType;
  showPlaces: boolean;
  traffic: boolean;
  buildings: boolean;
  pois: boolean;
  /** Overture businesses on the Android map. */
  businesses: boolean;
  setMapDetail(k: 'showPlaces' | 'traffic' | 'buildings' | 'pois' | 'businesses', v: boolean): void;
  setActiveRoom(id: string | null): void;
  setCircle(id: string | null): void;
  setUnread(n: number): void;
  bumpUnread(): void;
  setMapType(m: MapType): void;
};

export const useUi = create<UiState>((set) => ({
  activeRoom: null,
  circleId: null,
  unread: 0,
  mapType: 'auto',
  showPlaces: true,
  traffic: false,
  buildings: true,
  pois: true,
  businesses: true,
  setMapDetail: (k, v) => set({ [k]: v }),
  setActiveRoom: (activeRoom) => set({ activeRoom }),
  setCircle: (circleId) => set({ circleId }),
  setUnread: (unread) => set({ unread }),
  bumpUnread: () => set((s) => ({ unread: s.unread + 1 })),
  setMapType: (mapType) => set({ mapType }),
}));
