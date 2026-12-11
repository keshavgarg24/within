// What this person uses: recents (newest first), favourites, the skin tone and the picture style. Kept on the phone.
import { create } from 'zustand';
import { getKv, setKv } from '@/lib/chat/db';
import type { Draft } from '@/lib/chat/types';
import type { Provider } from './providers';

export type SavedSticker = Pick<Draft, 'kind' | 'body' | 'meta' | 'media_key'>;
type State = {
  loaded: boolean;
  recent: string[];
  favourites: string[];
  stickers: SavedSticker[]; // favourite stickers
  recentStickers: SavedSticker[];
  tone: number;
  style: Provider['id'];
};
const empty: State = { loaded: false, recent: [], favourites: [], stickers: [], recentStickers: [], tone: 0, style: 'system' };

export const useSaved = create<State>(() => empty);
export const stickerKey = (s: SavedSticker) => (s.meta?.sticker ? `${s.meta.sticker.pack}:${s.meta.sticker.id}` : (s.media_key ?? s.body ?? ''));

const keep = (patch: Partial<State>) => {
  useSaved.setState(patch);
  const { loaded: _l, ...all } = useSaved.getState();
  setKv('keyboard', all).catch(() => {});
};

export async function loadSaved() {
  const saved = await getKv<Partial<State>>('keyboard').catch(() => null);
  useSaved.setState({ ...empty, ...saved, loaded: true });
}
export const forgetSaved = () => useSaved.setState(empty);

export const usedEmoji = (e: string) => keep({ recent: [e, ...useSaved.getState().recent.filter((x) => x !== e)].slice(0, 48) });
export const toggleFavourite = (e: string) => {
  const f = useSaved.getState().favourites;
  keep({ favourites: f.includes(e) ? f.filter((x) => x !== e) : [e, ...f].slice(0, 200) });
};
export const usedSticker = (s: SavedSticker) => keep({ recentStickers: [s, ...useSaved.getState().recentStickers.filter((x) => stickerKey(x) !== stickerKey(s))].slice(0, 40) });
export const toggleSticker = (s: SavedSticker) => {
  const list = useSaved.getState().stickers;
  const has = list.some((x) => stickerKey(x) === stickerKey(s));
  keep({ stickers: has ? list.filter((x) => stickerKey(x) !== stickerKey(s)) : [s, ...list].slice(0, 120) });
};
export const setTone = (tone: number) => keep({ tone });
export const setStyle = (style: Provider['id']) => keep({ style });
