import { getKv, setKv } from './db';

// Sticker, GIF and emoji lists are fetched once and kept in the phone's database: the next time they open at once,
// and they refresh quietly when old. Nothing waits on the network for something it already has.

type Saved<T> = { at: number; value: T };
const memory = new Map<string, Saved<unknown>>();

export async function listFromCache<T>(key: string, maxAgeMs: number, fetcher: () => Promise<T>, onUpdate: (v: T) => void): Promise<void> {
  let saved = memory.get(key) as Saved<T> | undefined;
  if (!saved) {
    saved = (await getKv<Saved<T>>(`list:${key}`).catch(() => null)) ?? undefined;
    if (saved) memory.set(key, saved);
  }
  if (saved) onUpdate(saved.value);
  if (saved && Date.now() - saved.at < maxAgeMs) return;
  try {
    const value = await fetcher();
    const fresh = { at: Date.now(), value };
    memory.set(key, fresh);
    onUpdate(value);
    setKv(`list:${key}`, fresh).catch(() => {});
  } catch (e) {
    if (!saved) throw e; // with an old copy on screen, a failed refresh is not worth mentioning
  }
}
