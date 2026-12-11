import { useRouter } from 'expo-router';
import { Alert } from 'react-native';
import { useEffect, useRef, useState } from 'react';
import { api, friendly } from '@/lib/api';
import { syncChats } from '@/lib/chat/store';
import { holdInvite, useInvite } from '@/lib/invite';
import { isOnboarded } from '@/lib/onboarding';
import { useAuth } from '@/store/auth';
import { useToasts } from '@/store/toasts';
import { useUi } from '@/store/ui';

/** Joins the space or group an invite link pointed at, once the person is in the app. */
export function InviteHandler() {
  const router = useRouter();
  const pending = useInvite((s) => s.pending);
  const busy = useRef(false);
  const me = useAuth((s) => s.me?.id);
  const [ready, setReady] = useState(false);
  // wait for the welcome screens to finish: a join must not open on top of them
  useEffect(() => {
    if (!pending || !me) return setReady(false);
    let live = true;
    const check = () => isOnboarded(me).then((ok) => live && setReady(ok));
    check();
    const timer = setInterval(check, 1500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [pending, me]);
  useEffect(() => {
    if (!pending || !ready || busy.current) return;
    busy.current = true;
    holdInvite(null);
    const say = (title: string, body?: string) => useToasts.getState().push({ title, body, icon: 'people' });
    // The link does the walking, but the person still says yes: joining shares their location with strangers' phones.
    const ask = (title: string, body: string, yes: string) =>
      new Promise<boolean>((resolve) =>
        Alert.alert(title, body, [{ text: 'Not now', style: 'cancel', onPress: () => resolve(false) }, { text: yes, onPress: () => resolve(true) }], { cancelable: true, onDismiss: () => resolve(false) }),
      );
    (async () => {
      try {
        if (pending.kind === 'space') {
          const p = await api.get<{ name: string; owner: string; members: number; approval: boolean; joined: boolean }>(`/v1/circle-invites/${encodeURIComponent(pending.code)}`);
          if (p.joined) return say('You are already in', p.name);
          const people = `${p.members} ${p.members === 1 ? 'person' : 'people'}`;
          if (!(await ask(`Join “${p.name}”?`, `${p.owner} made this space, with ${people}. Members can see each other's location, and you can pause sharing at any time.${p.approval ? ' An admin has to approve you first.' : ''}`, p.approval ? 'Ask to join' : 'Join'))) return;
          const c = await api.post<{ id: string; name?: string; status?: string; circle_name?: string }>('/v1/circles/join', { code: pending.code });
          if (c.status === 'pending') return say('Request sent', `An admin of ${c.circle_name ?? 'the space'} has to approve you.`);
          useUi.getState().setCircle(c.id);
          say('You joined', c.name ?? 'the space');
        } else {
          const p = await api.get<{ name: string; members: number; approval: boolean; joined: boolean; id: string }>(`/v1/group-invites/${encodeURIComponent(pending.code)}`);
          if (p.joined) return router.push(`/chat/${p.id}` as never);
          if (!(await ask(`Join “${p.name}”?`, `${p.members} members are in this group chat.${p.approval ? ' An admin has to let you in.' : ''}`, p.approval ? 'Ask to join' : 'Join'))) return;
          const r = await api.post<{ id: string; joined: boolean }>(`/v1/group-invites/${encodeURIComponent(pending.code)}`);
          if (!r.joined) return say('Request sent', 'An admin has to let you in.');
          await syncChats();
          router.push(`/chat/${r.id}` as never);
        }
      } catch (e) {
        say('Could not join', e instanceof Error ? friendly(e.message) : 'The invite may have expired.');
      } finally {
        busy.current = false;
      }
    })();
  }, [pending, ready]);
  return null;
}
