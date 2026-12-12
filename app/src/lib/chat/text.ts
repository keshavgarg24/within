// Pure helpers for chat text. No React Native imports, so they run under `npm test`.
import type { ChatMessage, ChatRoom } from './types';

export function previewText(m: Pick<ChatMessage, 'kind' | 'body' | 'meta' | 'deleted'>): string {
  if (m.deleted) return 'This message was deleted';
  switch (m.kind) {
    case 'image':
      return m.body ? `📷 ${m.body}` : '📷 Photo';
    case 'video':
      return m.body ? `🎥 ${m.body}` : '🎥 Video';
    case 'voice':
      return `🎤 Voice message${m.meta.duration ? ` (${clockTime(m.meta.duration)})` : ''}`;
    case 'snap':
      return 'Snap';
    case 'location':
      return '📍 Location';
    case 'sticker':
      return 'Sticker';
    case 'gif':
      return 'GIF';
    case 'file':
      return `📄 ${m.meta.name ?? 'Document'}`;
    case 'poll':
      return `📊 ${m.meta.poll?.question ?? 'Poll'}`;
    case 'contact':
      return `👤 ${m.meta.contact?.name ?? 'Contact'}`;
    case 'system':
      return systemText(m.meta.system);
    case 'call':
      return callText(m.meta.call);
    default:
      return m.body;
  }
}

export function systemText(s: ChatMessage['meta']['system']): string {
  if (!s) return '';
  const who = s.actor_name;
  const them = s.names.join(', ');
  switch (s.event) {
    case 'created':
      return `${who} created the group “${s.value}”`;
    case 'added':
      return `${who} added ${them}`;
    case 'removed':
      return `${who} removed ${them}`;
    case 'left':
      return `${who} left`;
    case 'joined':
      return `${who} joined with the invite link`;
    case 'renamed':
      return `${who} changed the group name to “${s.value}”`;
    case 'role':
      return s.value === 'admin' ? `${them} is now an admin` : `${them} is no longer an admin`;
    case 'disappear':
      return s.value === '0s' ? `${who} turned off disappearing messages` : `${who} turned on disappearing messages`;
    default:
      return '';
  }
}

export function callText(c: ChatMessage['meta']['call']): string {
  if (!c) return 'Call';
  const what = c.mode === 'broadcast' ? 'Live audio' : c.mode === 'voiceroom' ? 'Voice room' : 'Voice call';
  if (!c.answered) return `📞 Missed ${what.toLowerCase()}`;
  return `📞 ${what} · ${clockTime(c.seconds)}`;
}

export function clockTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export function roomTitle(r: ChatRoom, me: string): string {
  if (r.kind !== 'dm') return r.name || 'Group';
  const other = r.members.find((m) => m.id !== me);
  return r.mine.look.nickname || other?.name || 'Chat';
}

export type Tick = 'sending' | 'failed' | 'sent' | 'delivered' | 'read';

/** WhatsApp-style ticks: delivered and read only once every other person has it. */
export function tickFor(m: ChatMessage, r: ChatRoom, me: string): Tick {
  if (m.state === 'failed') return 'failed';
  if (!m.id) return 'sending';
  const others = r.members.filter((x) => x.id !== me);
  if (others.length && others.every((x) => x.read >= m.id)) return 'read';
  if (others.length && others.every((x) => x.delivered >= m.id || x.read >= m.id)) return 'delivered';
  return 'sent';
}

const emojiCluster = /^(?:\p{Regional_Indicator}{2}|[#*0-9]️?⃣|\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?)*)/u;

/** The number of emoji if the text is only one to three of them (shown large), otherwise 0. */
export function bigEmojiCount(body: string): number {
  let rest = body.trim();
  let n = 0;
  while (rest && n < 4) {
    const m = emojiCluster.exec(rest);
    if (!m) return 0;
    n++;
    rest = rest.slice(m[0].length).trimStart();
  }
  return rest || n > 3 ? 0 : n;
}

/** Short greetings people send all the time, shown as a big picture card instead of a plain bubble. */
const PHRASES: [RegExp, string][] = [
  [/^(i )?(love|luv) (you|u|ya|yaa|ya all)( so much| lots)?$/, '🥰'],
  [/^(love|luv) (you|u|ya)$/, '🥰'],
  [/^(i )?miss (you|u|ya)( so much| lots)?$/, '🥹'],
  [/^(what'?s|whats|wassup|wazzup|whatsup|sup|what is) ?(up|going on)?$/, '👋'],
  [/^(hi|hello|hey|heyy|hii|hiya|yo)( there)?$/, '👋'],
  [/^good ?morning( all)?$/, '☀️'],
  [/^good ?night( all)?$/, '🌙'],
  [/^(thanks|thank you|thank u|thx|ty)( so much| a lot)?$/, '🙏'],
  [/^(congrats|congratulations)$/, '🎉'],
  [/^(happy birthday|hbd)$/, '🎂'],
  [/^(sorry|my bad)$/, '😔'],
  [/^(ok|okay|k|okk|okie)$/, '👍'],
  [/^(lol|lmao|haha+|hehe+)$/, '😂'],
  [/^(on my way|omw)$/, '🚗'],
  [/^(see you|see ya|cya|bye|byee)( soon| later)?$/, '👋'],
];
/** The emoji for a message that is only a short greeting, with the words kept for the caption; otherwise null. */
export function quickPhrase(body: string): { emoji: string; text: string } | null {
  const text = body.trim();
  if (!text || text.length > 24) return null;
  const key = text.toLowerCase().replace(/[!.?,~]+$/g, '').replace(/\s+/g, ' ');
  const hit = PHRASES.find(([re]) => re.test(key));
  return hit ? { emoji: hit[1], text: text.replace(/[!.]+$/g, '') } : null;
}

export const firstLink = (body: string) => /https:\/\/[^\s<>"']+[^\s<>"'.,!?)\]]/.exec(body)?.[0] ?? null;

/** The only remote picture a message may point at is a GIPHY GIF; anything else is ignored. */
export const gifUrl = (m: Pick<ChatMessage, 'kind' | 'meta'>) =>
  m.kind === 'gif' && /^https:\/\/([a-z0-9-]+\.)*giphy\.com\//i.test(m.meta.url ?? '') ? m.meta.url! : null;

/** The "@word" being typed just before the cursor, or null. */
export function mentionQuery(text: string, cursor: number): { start: number; query: string } | null {
  const upto = text.slice(0, cursor);
  const m = /(^|\s)@([^\s@]{0,30})$/.exec(upto);
  return m ? { start: upto.length - m[2]!.length - 1, query: m[2]!.toLowerCase() } : null;
}

/** Which of the picked mentions are still in the text when it is sent. */
export function keptMentions(body: string, picked: { id: string; label: string; type: 'user' | 'role' | 'all' }[]) {
  const here = picked.filter((p) => body.includes(`@${p.label}`));
  return {
    mentions: here.filter((p) => p.type === 'user').map((p) => p.id),
    mention_roles: here.filter((p) => p.type === 'role').map((p) => p.id),
    mention_all: here.some((p) => p.type === 'all'),
  };
}

/** What the emoji panel's delete key leaves: one whole character gone, even a family or a flag made of several. */
export function dropLast(text: string): string {
  const c = [...text];
  const code = (i: number) => c[i]?.codePointAt(0) ?? 0;
  const flag = (i: number) => code(i) >= 0x1f1e6 && code(i) <= 0x1f1ff;
  // parts that only ever hang on to what is before them: skin tones, variation selectors, keycap, tag letters
  const tail = (i: number) => (code(i) >= 0x1f3fb && code(i) <= 0x1f3ff) || code(i) === 0xfe0f || code(i) === 0x20e3 || (code(i) >= 0xe0020 && code(i) <= 0xe007f);
  if (flag(c.length - 1) && flag(c.length - 2)) return c.slice(0, -2).join('');
  let end = c.length - 1;
  for (;;) {
    while (end > 0 && tail(end)) end--;
    if (end >= 2 && code(end - 1) === 0x200d) end -= 2; // joined to the one before
    else break;
  }
  return c.slice(0, Math.max(end, 0)).join('');
}
