import { create } from 'zustand';

// Everything being sent to the server right now, so one place can show progress for photos, videos and stories.
export type Upload = { id: number; label: string; progress: number };
type State = { items: Upload[] };
export const useUploads = create<State>(() => ({ items: [] }));

let next = 1;
export function beginUpload(label: string): number {
  const id = next++;
  useUploads.setState((s) => ({ items: [...s.items, { id, label, progress: 0 }] }));
  return id;
}
export const moveUpload = (id: number, progress: number) =>
  useUploads.setState((s) => ({ items: s.items.map((u) => (u.id === id && Math.abs(progress - u.progress) >= 0.02 ? { ...u, progress } : u)) }));
export const endUpload = (id: number) => useUploads.setState((s) => ({ items: s.items.filter((u) => u.id !== id) }));
