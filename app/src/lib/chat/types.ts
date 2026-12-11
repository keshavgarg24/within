// Shapes of the chat API (server/internal/api/chat*.go).
import type { Envelope } from '../e2e/crypto';
export type Kind = 'text' | 'image' | 'video' | 'voice' | 'snap' | 'location' | 'sticker' | 'gif' | 'file' | 'poll' | 'contact' | 'system' | 'call';

export type Meta = {
  w?: number;
  h?: number;
  duration?: number;
  waveform?: number[];
  thumb?: string;
  name?: string;
  size?: number;
  mime?: string;
  sticker?: { pack: string; id: string };
  url?: string;
  poll?: { question: string; options: string[]; multi: boolean };
  contact?: { user_id: string; name: string };
  link?: { url: string; title: string; text?: string };
  reply?: { sender_id: string; body: string; kind: Kind };
  system?: { event: string; value: string; targets: string[] | null; names: string[]; actor_name: string };
  call?: { mode: string; seconds: number; answered: boolean };
  silent?: boolean;
  broadcast?: boolean;
  forwarded?: boolean;
  live?: { minutes: number; until?: string };
  /** End-to-end encryption: `enc` only exists on the wire; the app marks what it opened as `sealed`. */
  enc?: Envelope;
  sealed?: boolean;
  undecryptable?: boolean;
  /** The key of an encrypted attachment. */
  fk?: string;
  poll_count?: number;
  poll_multi?: boolean;
};

export type ChatMessage = {
  /** Server id; 0 while the message is still waiting to be sent. */
  id: number;
  room_id: string;
  sender_id: string;
  body: string;
  media_key: string | null;
  kind: Kind;
  view_once: boolean;
  viewed: boolean;
  reply_to: number | null;
  client_id?: string;
  created_at: string;
  expires_at: string | null;
  edited_at: string | null;
  deleted: boolean;
  forwarded: boolean;
  topic_id: string | null;
  mentions: string[];
  meta: Meta;
  rev: number;
  reactions: { user_id: string; emoji: string }[];
  votes: { user_id: string; option: number }[];
  /** Local only: how the send is going, and the file being sent. */
  state?: 'sending' | 'failed';
  error?: string;
  local_uri?: string;
};

export type RoomMember = {
  id: string;
  name: string;
  username: string;
  avatar_key: string | null;
  role: 'admin' | 'member';
  role_ids: string[];
  read: number;
  delivered: number;
  no_forward?: boolean;
  no_copy?: boolean;
  no_save?: boolean;
};

export type Look = { wallpaper?: string; folder?: string; nickname?: string; theme?: string };

export type ChatRoom = {
  id: string;
  kind: 'dm' | 'group' | 'circle';
  name: string;
  description: string;
  avatar_key: string | null;
  circle_id: string | null;
  created_at: string;
  rev: number;
  settings: {
    send_policy: 'all' | 'admins';
    edit_policy: 'all' | 'admins';
    add_policy: 'all' | 'admins';
    mention_all: 'all' | 'admins';
    slow_seconds: number;
    disappear_seconds: number;
    invite_approval: boolean;
  };
  mine: {
    role: 'admin' | 'member';
    pinned: boolean;
    muted_until: string | null;
    archived: boolean;
    locked: boolean;
    hidden: boolean;
    preview: 'full' | 'name' | 'none';
    marked_unread: boolean;
    mentions_only: boolean;
    look: Look;
    last_read_id: number;
    cleared_id: number;
  };
  members: RoomMember[];
  topics: { id: string; name: string; emoji: string; admin_only: boolean }[];
  roles: { id: string; name: string; color: string }[];
  pins: number[];
  unread: number;
  mentioned: number;
  call_id: string | null;
};

export type ChatPrefs = {
  notification_content: 'full' | 'name' | 'hidden';
  mentions_override_mute: boolean;
  keep_archived: boolean;
  read_on_reply: boolean;
  silence_unknown_callers: boolean;
  link_previews: boolean;
  auto_download: boolean;
};

export type SyncResponse = {
  rooms: ChatRoom[];
  messages: ChatMessage[];
  cursors: Record<string, number>;
  more: string[];
  removed: string[];
  hidden: number[] | null;
  starred: number[] | null;
  prefs: ChatPrefs;
};

/** What the composer hands to the send queue. */
export type Draft = {
  kind?: Kind;
  body?: string;
  media_key?: string;
  view_once?: boolean;
  reply_to?: number | null;
  topic_id?: string | null;
  mentions?: string[];
  mention_roles?: string[];
  mention_all?: boolean;
  meta?: Meta;
  expires_in?: number;
  /** A file on this phone to upload before sending. */
  file?: { uri: string; mime: string; purpose: 'chat' | 'snap' };
  /** Set once an attachment has been encrypted and uploaded. */
  fileKey?: string;
  /** The person agreed to send without encryption after being warned. */
  allowPlain?: boolean;
};
