// Privacy profiles: named bundles of choices that can be previewed before they are applied. Pure, so it is tested.

export type Audience = 'everyone' | 'contacts' | 'nobody';
export type Profile = {
  id: string;
  name: string;
  about: string;
  rules: Record<string, Audience>;
  prefs: { notification_content: 'full' | 'name' | 'hidden'; read_on_reply: boolean; link_previews: boolean; auto_download: boolean; silence_unknown_callers: boolean };
  device: { screenshots: 'allow' | 'chats' | 'app'; blurMedia: boolean; relockMinutes: number };
};

const rules = (presence: Audience, receipts: Audience, reach: Audience, share: Audience): Record<string, Audience> => ({
  online: presence, last_seen: presence, profile_photo: reach === 'nobody' ? 'contacts' : 'everyone', about: presence === 'nobody' ? 'contacts' : 'everyone',
  read_receipts: receipts, delivered_receipts: 'everyone', typing: receipts, recording: receipts, voice_played: receipts,
  message_me: 'contacts', call_me: reach === 'nobody' ? 'contacts' : reach, add_to_groups: 'contacts',
  forward_my_messages: share, copy_my_messages: share, save_my_media: share,
});

export const PROFILES: Profile[] = [
  {
    id: 'standard', name: 'Standard', about: 'Everything visible to your people. Full previews.',
    rules: rules('everyone', 'everyone', 'contacts', 'everyone'),
    prefs: { notification_content: 'full', read_on_reply: false, link_previews: true, auto_download: true, silence_unknown_callers: false },
    device: { screenshots: 'allow', blurMedia: false, relockMinutes: 5 },
  },
  {
    id: 'discreet', name: 'Discreet', about: 'Names only on the lock screen, no last seen, receipts once you reply.',
    rules: rules('nobody', 'everyone', 'contacts', 'everyone'),
    prefs: { notification_content: 'name', read_on_reply: true, link_previews: true, auto_download: true, silence_unknown_callers: true },
    device: { screenshots: 'allow', blurMedia: true, relockMinutes: 1 },
  },
  {
    id: 'maximum', name: 'Maximum privacy', about: 'Hidden presence and receipts, silent previews, screenshots blocked where the phone allows.',
    rules: rules('nobody', 'nobody', 'contacts', 'nobody'),
    prefs: { notification_content: 'hidden', read_on_reply: true, link_previews: false, auto_download: false, silence_unknown_callers: true },
    device: { screenshots: 'app', blurMedia: true, relockMinutes: 0 },
  },
  {
    id: 'work', name: 'Work', about: 'Names only, no typing or online status, media waits for a tap.',
    rules: rules('nobody', 'nobody', 'contacts', 'everyone'),
    prefs: { notification_content: 'name', read_on_reply: true, link_previews: true, auto_download: false, silence_unknown_callers: true },
    device: { screenshots: 'chats', blurMedia: true, relockMinutes: 1 },
  },
];

const RULE_NAMES: Record<string, string> = {
  online: 'Online', last_seen: 'Last seen', profile_photo: 'Profile photo', about: 'About', read_receipts: 'Read receipts', delivered_receipts: 'Delivery receipts',
  typing: 'Typing', recording: 'Recording', voice_played: 'Voice played', message_me: 'Who can message', call_me: 'Who can call', add_to_groups: 'Who can add to groups',
  forward_my_messages: 'Forwarding', copy_my_messages: 'Copying', save_my_media: 'Saving media',
  notification_content: 'Notifications show', read_on_reply: 'Receipts only on reply', link_previews: 'Link previews', auto_download: 'Auto-download media', silence_unknown_callers: 'Silence unknown callers',
  screenshots: 'Block screenshots', blurMedia: 'Blur photos until tapped', relockMinutes: 'Lock again after',
};

const WORDS: Record<string, string> = { everyone: 'Everyone', contacts: 'My people', nobody: 'Nobody', full: 'Name and message', name: 'Name only', hidden: 'Neither', allow: 'No', chats: 'In chats', app: 'Whole app', only: 'Some people', except: 'Most people' };
export const describeValue = (key: string, v: unknown) => (typeof v === 'boolean' ? (v ? 'On' : 'Off') : key === 'relockMinutes' ? (v === 0 ? 'Leaving the app' : `${v} min`) : (WORDS[String(v)] ?? String(v)));

export type Change = { label: string; from: string; to: string };
export type Current = { rules: Record<string, string>; prefs: Record<string, unknown>; device: Record<string, unknown> };

/** Exactly what applying a profile would change. */
export function changes(current: Current, p: Profile): Change[] {
  const out: Change[] = [];
  const compare = (have: Record<string, unknown>, want: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(want)) {
      if (have[k] !== v) out.push({ label: RULE_NAMES[k] ?? k, from: describeValue(k, have[k]), to: describeValue(k, v) });
    }
  };
  compare(current.rules, p.rules);
  compare(current.prefs, p.prefs);
  compare(current.device, p.device);
  return out;
}

export type Schedule = { profile: string; from: number; to: number; weekdaysOnly: boolean };

/** Which scheduled profile, if any, should be active at this moment. Hours may wrap past midnight. */
export function scheduledProfile(list: Schedule[], now: Date): string | null {
  const h = now.getHours();
  const weekend = now.getDay() === 0 || now.getDay() === 6;
  const hit = list.find((s) => !(s.weekdaysOnly && weekend) && (s.from <= s.to ? h >= s.from && h < s.to : h >= s.from || h < s.to));
  return hit?.profile ?? null;
}
