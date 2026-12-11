// Within's own stickers are drawn on the phone from these few fields, so a sticker costs a few bytes to send and
// nothing to download. Animated ones are Google's Noto Animated Emoji (CC BY 4.0), fetched once and cached.

export type Mood = 'happy' | 'grin' | 'love' | 'wink' | 'sad' | 'cry' | 'angry' | 'sleepy' | 'wow' | 'cool' | 'worried' | 'yum';
export type Prop = 'none' | 'hearts' | 'zzz' | 'cup' | 'phone' | 'sun' | 'moon' | 'confetti' | 'car' | 'pin' | 'drops' | 'spark' | 'plate' | 'steam' | 'check' | 'clock';
export type StickerDef = { id: string; mood: Mood; prop: Prop; caption: string };

const s = (id: string, mood: Mood, prop: Prop, caption: string): StickerDef => ({ id, mood, prop, caption });

const EVERYDAY: StickerDef[] = [
  s('hi', 'grin', 'spark', 'Hii!'), s('gm', 'happy', 'sun', 'Good morning'), s('gn', 'sleepy', 'moon', 'Good night'), s('omw', 'cool', 'car', 'On my way'),
  s('reached', 'grin', 'pin', 'Reached!'), s('where', 'worried', 'pin', 'Where are you?'), s('callme', 'happy', 'phone', 'Call me'), s('ok', 'wink', 'check', 'Okay!'),
  s('thanks', 'love', 'spark', 'Thank you'), s('sorry', 'worried', 'drops', 'Sorry…'), s('wait', 'worried', 'clock', '5 minutes'), s('miss', 'sad', 'hearts', 'Miss you'),
  s('love', 'love', 'hearts', 'Love you'), s('party', 'grin', 'confetti', 'Party!'), s('bday', 'love', 'confetti', 'Happy birthday'), s('lol', 'grin', 'drops', 'LOL'),
  s('sleep', 'sleepy', 'zzz', 'So sleepy'), s('angry', 'angry', 'steam', 'Not funny'), s('cry', 'cry', 'drops', 'Noooo'), s('wow', 'wow', 'spark', 'Whoa!'),
];

const DESI: StickerDef[] = [
  s('arre', 'wow', 'spark', 'Arre yaar!'), s('scene', 'cool', 'none', 'Kya scene?'), s('chai', 'yum', 'cup', 'Chai?'), s('pakka', 'wink', 'check', 'Pakka!'),
  s('aaraha', 'grin', 'car', 'Bas aa raha'), s('khana', 'yum', 'plate', 'Khana khaya?'), s('jaldi', 'worried', 'clock', 'Jaldi aao!'), s('mast', 'cool', 'spark', 'Ekdum mast'),
  s('chalo', 'grin', 'pin', 'Chalo!'), s('theek', 'happy', 'check', 'Theek hai'), s('bhook', 'sad', 'plate', 'Bhook lagi'), s('uthgaye', 'sleepy', 'sun', 'Uth gaye?'),
  s('kidhar', 'worried', 'phone', 'Kidhar ho?'), s('shabash', 'grin', 'confetti', 'Shabash!'), s('gussa', 'angry', 'steam', 'Gussa hoon'), s('yaad', 'cry', 'hearts', 'Yaad aa rahi'),
];

export type StickerPack = { id: string; name: string; icon: string; body: string; face: 'blob' | 'cat' | 'bear'; stickers: StickerDef[] };

export const PACKS: StickerPack[] = [
  { id: 'momo', name: 'Momo', icon: '🥟', body: '#FFE3C2', face: 'blob', stickers: EVERYDAY },
  { id: 'billu', name: 'Billu', icon: '🐱', body: '#FFC46B', face: 'cat', stickers: DESI },
  { id: 'bhalu', name: 'Bhalu', icon: '🐻', body: '#C9976B', face: 'bear', stickers: [...EVERYDAY.slice(0, 12), ...DESI.slice(0, 8)] },
];

export const findSticker = (pack: string, id: string) => {
  const p = PACKS.find((x) => x.id === pack);
  const def = p?.stickers.find((x) => x.id === id);
  return p && def ? { pack: p, def } : null;
};

export const ANIMATED_PACK = 'noto';

/** Shown until the full animated catalogue has loaded from the server (or when offline). */
export const ANIMATED = '😀 😂 🥰 😍 😘 🤗 🤔 😎 🥳 🥺 😭 😡 ❤️ 💯 🔥 ✨ 🎉 🎂 👍 👏 🙏 👋 🐶 🐱 ☕'.split(' ');

export const fromCodepoints = (id: string) => String.fromCodePoint(...id.split('_').map((c) => parseInt(c, 16)));

/** GIPHY's see-through stickers travel as their id only, so the address a phone loads is always GIPHY's own. */
export const GIPHY_PACK = 'giphy';
export const giphyStickerUrl = (id: string) => `https://media.giphy.com/media/${id}/200w.webp`;

export const codepoints = (emoji: string) => [...emoji].map((c) => c.codePointAt(0)!.toString(16)).join('_');
export const animatedUrl = (id: string) => `https://fonts.gstatic.com/s/e/notoemoji/latest/${id}/512.webp`;
