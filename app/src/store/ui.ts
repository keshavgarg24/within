import { create } from 'zustand';

type UiState = {
  activeRoom: string | null; // chat currently on screen (no banner for it)
  circleId: string | null; // circle shown on the map
  unread: number; // unread in-app notifications
  setActiveRoom(id: string | null): void;
  setCircle(id: string | null): void;
  setUnread(n: number): void;
  bumpUnread(): void;
};

export const useUi = create<UiState>((set) => ({
  activeRoom: null,
  circleId: null,
  unread: 0,
  setActiveRoom: (activeRoom) => set({ activeRoom }),
  setCircle: (circleId) => set({ circleId }),
  setUnread: (unread) => set({ unread }),
  bumpUnread: () => set((s) => ({ unread: s.unread + 1 })),
}));
