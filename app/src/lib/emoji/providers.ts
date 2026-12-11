// The picture sets an emoji can be sent in. "System" is the phone's own font (Apple's on iPhone). The others are
// openly licensed sets from github.com/realityripple/emoji, fetched on demand and cached, so the app stays small.
// The Apple, WhatsApp, Samsung, Facebook and JoyPixels artwork in that repository belongs to those companies and is
// deliberately not used.

export type Provider = { id: 'system' | 'fl' | 'tw' | 'om' | 'nt' | 'bl'; name: string; folder?: string; credit: string };

export const PROVIDERS: Provider[] = [
  { id: 'system', name: 'System', credit: "Your phone's own emoji" },
  { id: 'fl', name: 'Fluent 3D', credit: 'Fluent Emoji 3D by Microsoft, MIT' },
  { id: 'tw', name: 'Twemoji', folder: 'twemoji', credit: 'Twemoji, CC BY 4.0' },
  { id: 'om', name: 'OpenMoji', folder: 'openmoji', credit: 'OpenMoji, CC BY-SA 4.0' },
  { id: 'nt', name: 'Noto', folder: 'noto', credit: 'Noto Emoji by Google, OFL' },
  { id: 'bl', name: 'Blob', folder: 'blob', credit: 'Blobmoji, OFL' },
];

const BASE = 'https://cdn.jsdelivr.net/gh/realityripple/emoji@15.1.1';

/** "1f468_200d_1f469": the codepoints of a whole emoji, as it travels in a message. */
export const emojiId = (emoji: string) => [...emoji].map((c) => c.codePointAt(0)!.toString(16).padStart(4, '0')).join('_');
export const fromId = (id: string) => String.fromCodePoint(...id.split('_').map((c) => parseInt(c, 16)));

const FLUENT = 'https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets';
const OPENMOJI = 'https://cdn.jsdelivr.net/gh/hfg-gmuend/openmoji@15.1.0/color/618x618';

/** The picture for a sent sticker, or null if the pack is not one of these sets or the id is not codepoints. */
export function emojiImage(pack: string, id: string): string | null {
  if (pack === 'omx') return /^[0-9a-f]{4,6}$/.test(id) ? `${OPENMOJI}/${id.toUpperCase()}.png` : null;
  if (!/^[0-9a-f]{4,6}(_[0-9a-f]{4,6})*$/.test(id)) return null;
  if (pack === 'fl') return `${FLUENT}/${id.replace(/_/g, '-')}.webp`;
  const p = PROVIDERS.find((x) => x.id === pack);
  return p?.folder ? `${BASE}/${p.folder}/${id.replace(/_/g, '-')}.png` : null;
}
