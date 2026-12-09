// iOS system surfaces: Home/Lock Screen widget, Live Activity + Dynamic Island, and Siri's list of people.
import * as AppIntents from 'expo-app-intents';
import { addPushToStartTokenListener } from 'expo-widgets';
import { familyActivity, type FamilyActivityProps } from '@/widgets/FamilyActivity';
import { familyWidget } from '@/widgets/FamilyWidget';
import type { FamilyWidgetProps } from '@/widgets/types';
import { api } from './api';
import { API_URL } from './config';
import { Native } from './native';

export function updateWidget(props: FamilyWidgetProps) {
  try {
    familyWidget.updateSnapshot(props);
  } catch {
    /* widgets unavailable */
  }
}

export function publishPeople(people: { id: string; title: string }[]) {
  AppIntents.setEntityCatalogAsync('person', people).catch(() => {});
}

const register = (token: string, kind: 'start' | 'update', ref = '') => api.put('/v1/me/activity-token', { token, kind, ref }).catch(() => {});

const watched = new Set<string>();
function watchTokens() {
  try {
    for (const a of familyActivity.getInstances()) {
      const id = a.getId();
      if (watched.has(id)) continue;
      watched.add(id);
      // The activity's subject is in its props; updates are registered against that person.
      const ref = refs.get(id) ?? '';
      a.getPushToken().then((t) => t && register(t, 'update', ref)).catch(() => {});
      a.addPushTokenListener((e) => register(e.pushToken, 'update', ref));
    }
  } catch {
    /* unsupported */
  }
}
const refs = new Map<string, string>();

/** Registers for push-to-start, so SOS and journeys appear on the Lock Screen even when the app is closed. */
export function registerActivities() {
  const sub = addPushToStartTokenListener((e) => register(e.activityPushToStartToken, 'start'));
  watchTokens();
  return () => sub.remove();
}

/** Shows (or refreshes) the activity for one person, e.g. my own journey or a SOS I am following. */
export function showActivity(props: FamilyActivityProps) {
  try {
    const existing = familyActivity.getInstances().find((a) => refs.get(a.getId()) === props.userId);
    if (existing) {
      existing.update(props);
      return;
    }
    const a = familyActivity.start(props, `within:///member/${props.userId}`);
    refs.set(a.getId(), props.userId);
    watchTokens();
  } catch {
    /* Live Activities switched off */
  }
}

export function endActivity(userId: string) {
  try {
    for (const a of familyActivity.getInstances()) {
      if (refs.get(a.getId()) === userId) a.end('immediate');
    }
  } catch {
    /* nothing running */
  }
}

/** Gives Siri a narrow, revocable token so voice commands can be answered without opening the app. */
export async function provisionSiri() {
  if (!Native) return;
  try {
    const r = await api.post<{ token: string }>('/v1/me/siri-token');
    Native.setSiriConfig(API_URL, r.token);
  } catch {
    /* Siri falls back to opening the app */
  }
}

export async function revokeSiri() {
  Native?.clearSiriConfig();
  await api.del('/v1/me/siri-token').catch(() => {});
}
