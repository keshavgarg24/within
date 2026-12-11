import { holdInvite, parseInvite } from '@/lib/invite';

// Every address that opens the app comes through here first. An invite is remembered and the app opens on its home
// screen, so a link works whether or not the person was signed in yet.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  const invite = parseInvite(path.startsWith('/') ? `https://within.keshavgarg.com${path}` : path);
  if (invite) {
    holdInvite(invite);
    return '/';
  }
  return path;
}
