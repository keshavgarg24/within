import { create } from 'zustand';

// An invite that arrived as a link (or was copied by the invite page) waits here until the person is signed in and
// past the welcome screens, then the app joins it for them. No code has to be typed.

export type Invite = { kind: 'space' | 'group'; code: string };
export const useInvite = create<{ pending: Invite | null }>(() => ({ pending: null }));

const CODE = /^[A-Za-z0-9]{4,24}$/;

/** Reads any form of invite address: https://site/join/CODE, https://site/g/CODE, within://join?code=CODE ... */
export function parseInvite(url: string): Invite | null {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    const host = u.protocol === 'within:' ? u.hostname : parts.shift();
    const code = u.searchParams.get('code') ?? (u.protocol === 'within:' ? parts[0] : parts[0]);
    if (!code || !CODE.test(code)) return null;
    if (host === 'join') return { kind: 'space', code: code.toUpperCase() };
    if (host === 'g' || host === 'join-group') return { kind: 'group', code };
  } catch {
    /* not a link */
  }
  return null;
}

/** "within-invite:space:CODE", left on the clipboard by the invite page before the app was installed. */
export function parseCopied(text: string): Invite | null {
  const m = /^within-invite:(space|group):([A-Za-z0-9]{4,24})$/.exec(text.trim());
  return m ? { kind: m[1] as Invite['kind'], code: m[2]! } : null;
}

export const holdInvite = (i: Invite | null) => useInvite.setState({ pending: i });
