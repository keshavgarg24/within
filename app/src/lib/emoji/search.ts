// Emoji search, all on the phone. No app imports, so node can test it.

export type Emoji = { unicode: string; label: string; group?: number; order?: number; tags?: string[]; skins?: { unicode: string }[]; hexcode?: string };
export type Indexed = Emoji & { words: string[]; text: string };

// words people type that the official names do not use
const SYNONYMS: Record<string, string> = { lol: 'laugh', haha: 'laugh', love: 'heart', sad: 'cry', ok: 'ok', yes: 'thumbs up', no: 'thumbs down', hi: 'waving', bye: 'waving', thanks: 'folded hands', pray: 'folded hands', party: 'party', food: 'food', angry: 'angry' };

export function index(list: Emoji[], codes: Record<string, string | string[]> = {}): Indexed[] {
  return list.map((e) => {
    const aliases = ([] as string[]).concat(codes[e.hexcode ?? ''] ?? []).map((c) => c.replace(/_/g, ' '));
    const text = [e.label, ...(e.tags ?? []), ...aliases].join(' ').toLowerCase();
    return { ...e, text, words: text.split(/[^a-z0-9+]+/).filter(Boolean) };
  });
}

/** Best matches first: the name itself, then words that start with what was typed, then anything containing it. */
export function search(all: Indexed[], query: string, limit = 90): Indexed[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const also = SYNONYMS[q];
  const scored: { e: Indexed; s: number }[] = [];
  for (const e of all) {
    const label = e.label.toLowerCase();
    const s =
      label === q ? 100 : label.startsWith(q) ? 80 : e.words.includes(q) ? 70 : e.words.some((w) => w.startsWith(q)) ? 50 : also && e.text.includes(also) ? 40 : q.length > 2 && e.text.includes(q) ? 20 : 0;
    if (s) scored.push({ e, s });
  }
  return scored.sort((a, b) => b.s - a.s || (a.e.order ?? 0) - (b.e.order ?? 0)).slice(0, limit).map((x) => x.e);
}
