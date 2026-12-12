import { Image } from 'expo-image';
import * as Network from 'expo-network';
import { api } from '@/lib/api';
import { allEmoji } from '@/lib/emoji/data';
import { emojiId, emojiImage } from '@/lib/emoji/providers';
import { loadSaved, useSaved } from '@/lib/emoji/saved';
import { getKv, setKv } from './db';
import { listFromCache } from './listCache';
import { animatedUrl } from './stickers';

// The emoji and sticker keyboard should open instantly, never "load". A moment after sign-in this fills the phone's own
// database with the sticker lists and downloads the most used pictures into the disk cache, once. After that the keyboard
// reads from the phone, works offline, and a daily refresh runs quietly in the background.

type Group = { name: string; items: { id: string }[] };
const DAY = 24 * 3600_000;
let started = false;

async function run() {
  let animated: Group[] = [];
  let extras: Group[] = [];
  let fluent: Group[] = [];
  let previews: string[] = [];
  await Promise.allSettled([
    loadSaved(),
    Promise.resolve().then(() => allEmoji()),
    listFromCache<Group[]>('stickers:animated', 7 * DAY, () => api.get('/v1/stickers/animated'), (l) => (animated = l)),
    listFromCache<Group[]>('stickers:fluent', 7 * DAY, () => api.get('/v1/stickers/fluent'), (l) => (fluent = l)),
    listFromCache<Group[]>('stickers:extras', 7 * DAY, () => api.get('/v1/stickers/extras'), (l) => (extras = l)),
    listFromCache<{ preview?: string }[]>('gif:stickers:', DAY, () => api.get('/v1/gifs?kind=stickers&q='), (l) => (previews = (Array.isArray(l) ? l : []).map((g) => g.preview).filter((u): u is string => !!u))),
  ]);
  const wifi = (await Network.getNetworkStateAsync().catch(() => null))?.type === Network.NetworkStateType.WIFI;
  // every picture of the three animated sets, in an even mix so each tab fills at the same pace
  const lists = [animated, fluent, extras].map((groups, k) =>
    groups.flatMap((g) => g.items).map((i) => (k === 0 ? animatedUrl(i.id) : emojiImage(k === 1 ? 'fla' : 'omx', i.id))).filter((u): u is string => !!u),
  );
  const urls: string[] = [];
  for (let n = 0; lists.some((l) => n < l.length); n++) lists.forEach((l) => l[n] && urls.push(l[n]!));
  // Pictures already downloaded are kept on the phone by the image cache; this remembers how far the download has got, so
  // each launch continues from there until everything is on the phone, then stops.
  const done = (await getKv<number>('warm_cursor').catch(() => 0)) ?? 0;
  const budget = wifi ? (done === 0 ? 450 : 240) : done === 0 ? 40 : 0;
  const batch = urls.slice(done, done + budget);
  for (let i = 0; i < batch.length; i += 20) {
    await Image.prefetch(batch.slice(i, i + 20), 'disk').catch(() => {});
    await setKv('warm_cursor', done + Math.min(batch.length, i + 20)).catch(() => {});
    await new Promise((r) => setTimeout(r, 120)); // small batches, so the chat is never competing with the downloads
  }
  if (previews.length) await Image.prefetch(previews.slice(0, 40), 'disk').catch(() => {});
  // the emoji of the chosen picture style, most used groups first, so the emoji tab never shows an empty square. This
  // continues across launches and stops when the whole style is on the phone.
  const style = useSaved.getState().style;
  if (style !== 'system' && wifi) {
    const faces = allEmoji().map((e) => emojiImage(style, emojiId(e.unicode))).filter((u): u is string => !!u);
    const at = (await getKv<number>(`warm_emoji_${style}`).catch(() => 0)) ?? 0;
    const part = faces.slice(at, at + 400);
    for (let i = 0; i < part.length; i += 25) {
      await Image.prefetch(part.slice(i, i + 25), 'disk').catch(() => {});
      await setKv(`warm_emoji_${style}`, at + Math.min(part.length, i + 25)).catch(() => {});
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

/** Starts the one-time warm-up a little after launch. Safe to call again. */
export function warmKeyboard() {
  if (started) return;
  started = true;
  setTimeout(() => void run().catch(() => {}), 2500);
}
