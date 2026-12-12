import { create } from 'zustand';

export type Toast = { id: number; title: string; body?: string; icon?: string; tone?: 'default' | 'danger'; href?: string; avatar?: { name: string; key?: string | null } };

type ToastState = {
  toasts: Toast[];
  push(t: Omit<Toast, 'id'>): void;
  dismiss(id: number): void;
};

let next = 1;
export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push: (t) => {
    const id = next++;
    set({ toasts: [...get().toasts.slice(-2), { ...t, id }] });
    setTimeout(() => get().dismiss(id), t.tone === 'danger' ? 8000 : 4200);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((x) => x.id !== id) }),
}));
