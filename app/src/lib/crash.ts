import * as Notifications from 'expo-notifications';
import { api } from './api';

export const CRASH_SECONDS = 30;
let pending: ReturnType<typeof setTimeout> | null = null;
let sentAt = 0;
const listeners = new Set<(open: boolean) => void>();

export const onCrash = (f: (open: boolean) => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

/** A hard impact at speed: ask "are you OK?" and alert every circle unless cancelled in time. */
export function crashSuspected(speed: number) {
  if (pending) return;
  listeners.forEach((f) => f(true));
  Notifications.scheduleNotificationAsync({
    content: { title: 'Are you OK?', body: `Possible crash. Your circle is alerted in ${CRASH_SECONDS} seconds unless you cancel.`, sound: true, data: { type: 'crash_check' } },
    trigger: null,
  }).catch(() => {});
  pending = setTimeout(() => sendCrash(speed).catch(() => {}), CRASH_SECONDS * 1000);
}

export function cancelCrash() {
  if (pending) clearTimeout(pending);
  pending = null;
  listeners.forEach((f) => f(false));
}

export async function sendCrash(speed: number) {
  cancelCrash();
  if (Date.now() - sentAt < 120_000) return; // the countdown and the screen can both get here
  sentAt = Date.now();
  try {
    const circles = await api.get<{ id: string }[]>('/v1/circles');
    const results = await Promise.allSettled(circles.map((c) => api.post(`/v1/circles/${c.id}/crash`, { speed, confirmed: false })));
    if (!results.some((r) => r.status === 'fulfilled')) throw new Error('nobody was alerted');
  } catch (e) {
    sentAt = 0;
    throw e;
  }
}
