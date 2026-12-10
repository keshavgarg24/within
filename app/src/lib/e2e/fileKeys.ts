// The key of each encrypted attachment, learnt from the messages on this phone. It lets the media cache decrypt a
// download without every screen having to carry the key around.
const keys = new Map<string, string>();

export function noteFileKeys(messages: { media_key: string | null; meta?: { fk?: string } }[]) {
  for (const m of messages) if (m.media_key && m.meta?.fk) keys.set(m.media_key, m.meta.fk);
}

export const fileKeyFor = (mediaKey: string) => keys.get(mediaKey);
export const forgetFileKeys = () => keys.clear();
