import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import { Accelerometer, Gyroscope } from 'expo-sensors';
import * as TaskManager from 'expo-task-manager';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Network from 'expo-network';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import { api } from './api';
import { crashSuspected } from './crash';
import { createLocationFilter } from './locationFilter';
import { realtime } from './realtime';
import type { Point } from '@/types';

export const LOCATION_TASK = 'within-background-location';

type Mode = 'idle' | 'driving' | 'watched';
let mode: Mode = 'idle';
let watchedUntil = 0;
let lastMovingAt = 0;
let handledPhone = 0;
let lastSpeed = 0;
let lastSpeedAt = 0;
let sensors: { remove(): void }[] = [];

const OPTIONS: Record<Mode, Location.LocationTaskOptions> = {
  // battery friendly while still; precise and frequent when it matters
  idle: { accuracy: Location.Accuracy.Balanced, distanceInterval: 20, timeInterval: 15_000 },
  driving: { accuracy: Location.Accuracy.High, distanceInterval: 8, timeInterval: 2_000 },
  watched: { accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 3, timeInterval: 1_500 },
};

// Android refuses to restart the location service while the app is closed, so a mode change would silently fail and
// leave the phone on rough, slow updates. It therefore runs one precise profile all the time. iPhone can change.
// A fix at least every 8 s and 10 m: a car then leaves a point about every 100-150 m, which keeps trips and speed checks true.
const ANDROID: Location.LocationTaskOptions = { accuracy: Location.Accuracy.High, distanceInterval: 10, timeInterval: 8_000 };

const options = (m: Mode): Location.LocationTaskOptions => ({
  ...(Platform.OS === 'android' ? ANDROID : OPTIONS[m]),
  pausesUpdatesAutomatically: false,
  showsBackgroundLocationIndicator: false,
  activityType: m === 'driving' ? Location.ActivityType.AutomotiveNavigation : Location.ActivityType.Other,
  foregroundService: {
    notificationTitle: 'Within is sharing your location',
    notificationBody: 'Your spaces can see you are safe.',
    notificationColor: '#a63d60',
  },
});

/** While driving, watch for a crash-sized impact and for the phone being handled. */
function setSensors(on: boolean) {
  sensors.forEach((s) => s.remove());
  sensors = [];
  if (!on) return;
  Accelerometer.setUpdateInterval(100);
  Gyroscope.setUpdateInterval(200);
  sensors = [
    Accelerometer.addListener(({ x, y, z }) => {
      // the speed must be from just now: a phone dropped at home minutes after a ride is not a crash
      if (Math.hypot(x, y, z) > 4 && lastSpeed > 6 && Date.now() - lastSpeedAt < 30_000) crashSuspected(lastSpeed);
    }),
    Gyroscope.addListener(({ x, y, z }) => {
      if (Math.hypot(x, y, z) > 2) handledPhone = Date.now();
    }),
  ];
}

async function setMode(next: Mode) {
  if (next === mode) return;
  mode = next;
  setSensors(Date.now() - lastMovingAt < 3 * 60_000); // a drive includes its stops
  if (Platform.OS === 'android') return; // the one profile already covers every mode
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
    await Location.startLocationUpdatesAsync(LOCATION_TASK, options(next)).catch(() => {});
  }
}

function adapt(speed: number) {
  const now = Date.now();
  lastSpeed = speed;
  lastSpeedAt = now;
  if (speed > 6) lastMovingAt = now;
  const driving = now - lastMovingAt < 3 * 60_000;
  setMode(now < watchedUntil ? 'watched' : driving ? 'driving' : 'idle').catch(() => {});
}

/** Someone in my circle is looking at me: report precisely for a short while. */
export function watchFor(seconds: number) {
  watchedUntil = Date.now() + seconds * 1000;
  setMode('watched').catch(() => {});
}

async function battery() {
  try {
    const level = Math.round((await Battery.getBatteryLevelAsync()) * 100);
    const st = await Battery.getBatteryStateAsync();
    return { battery: level, charging: st === Battery.BatteryState.CHARGING || st === Battery.BatteryState.FULL };
  } catch {
    return { battery: -1, charging: false };
  }
}

export async function toPoint(l: Location.LocationObject): Promise<Point> {
  const accuracy = l.coords.accuracy ?? 0;
  // a speed read from a vague fix (indoors, between buildings) is noise, and noise raises false driving alerts
  const speed = accuracy <= 65 ? Math.max(0, l.coords.speed ?? 0) : 0;
  return {
    ts: new Date(l.timestamp).toISOString(),
    lat: l.coords.latitude,
    lng: l.coords.longitude,
    accuracy,
    speed,
    heading: Math.max(0, l.coords.heading ?? 0),
    ...(await battery()),
    activity: speed >= 7 ? 'driving' : speed > 0.7 ? 'moving' : 'still',
    phone_use: speed > 6 && Date.now() - handledPhone < 5_000,
  };
}

// Fixes that could not be sent (a tunnel, no signal) wait in memory only and go out with the next batch. Nothing is
// written to the phone's storage: if the app is killed in a dead zone those few fixes are simply lost.
const pending: Point[] = [];
const MAX_PENDING = 400;

let sending: Promise<void> = Promise.resolve();

/** Live socket while the app is on screen (iOS suspends sockets in the background), otherwise REST. */
export function sendPoints(points: Point[]): Promise<void> {
  sending = sending.then(async () => {
    if (points.length === 0) return;
    if (pending.length === 0 && AppState.currentState === 'active' && realtime.send('loc', { points })) return;
    const all = [...pending.splice(0), ...points];
    try {
      for (let i = 0; i < all.length; i += 500) {
        const r = await api.post<{ watched: boolean }>('/v1/location', { points: all.slice(i, i + 500) });
        if (r.watched) watchFor(45);
      }
    } catch {
      pending.push(...all.slice(-MAX_PENDING));
    }
  });
  return sending;
}

const listeners = new Set<(p: Point) => void>();
/** My own fixes, for drawing myself on the map without waiting for the server. */
export const onOwnPoint = (f: (p: Point) => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

// Raw fixes wander and sometimes jump; see locationFilter.ts. One filter for the whole stream, background or not.
const filter = createLocationFilter();

async function handle(locations: Location.LocationObject[]) {
  const cleaned: Location.LocationObject[] = [];
  for (const l of [...locations].sort((a, b) => a.timestamp - b.timestamp)) {
    const out = filter.accept({ ts: l.timestamp, lat: l.coords.latitude, lng: l.coords.longitude, accuracy: l.coords.accuracy ?? 0, speed: l.coords.speed, heading: l.coords.heading });
    if (out) cleaned.push({ ...l, coords: { ...l.coords, latitude: out.lat, longitude: out.lng, accuracy: out.accuracy > 0 ? out.accuracy : l.coords.accuracy } });
  }
  const points = await Promise.all(cleaned.map(toPoint));
  const last = points[points.length - 1];
  if (!last) return;
  adapt(last.speed);
  listeners.forEach((f) => f(last));
  await sendPoints(points);
}

// Runs even when the app is closed or backgrounded (iOS relaunches it for significant movement).
TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
  if (error) return;
  const { locations } = (data ?? {}) as { locations?: Location.LocationObject[] };
  if (locations?.length) await handle(locations).catch(() => {});
});

export type TrackingState = 'granted' | 'foreground-only' | 'denied' | 'undetermined';

export async function trackingPermission(): Promise<TrackingState> {
  const fg = await Location.getForegroundPermissionsAsync();
  if (fg.status === 'undetermined') return 'undetermined';
  if (fg.status !== 'granted') return 'denied';
  const bg = await Location.getBackgroundPermissionsAsync();
  return bg.status === 'granted' ? 'granted' : 'foreground-only';
}

/** Asks for "While using" then "Always", the order iOS requires. */
export async function requestTracking(): Promise<TrackingState> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return 'denied';
  const bg = await Location.requestBackgroundPermissionsAsync();
  return bg.status === 'granted' ? 'granted' : 'foreground-only';
}

let foreground: Location.LocationSubscription | null = null;

export async function startTracking() {
  const state = await trackingPermission();
  if (state === 'granted') {
    foreground?.remove();
    foreground = null;
    await Location.startLocationUpdatesAsync(LOCATION_TASK, options(mode));
  } else if (state === 'foreground-only' && !foreground) {
    foreground = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.High, timeInterval: 4000, distanceInterval: 8 },
      (l) => void handle([l]).catch(() => {}),
    );
  }
  return state;
}

export async function stopTracking() {
  foreground?.remove();
  foreground = null;
  setSensors(false);
  filter.reset();
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  pending.length = 0;
}

/** A single fresh reading, used to centre the map, answer "where are you?" and drop pins. */
export async function currentPoint(): Promise<Point | null> {
  try {
    const l = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    return await toPoint(l);
  } catch {
    return null;
  }
}

// ---- native geofences: arrivals and departures are noticed by the OS itself, even if the phone has not moved ----

export const GEOFENCE_TASK = 'within-geofence';

TaskManager.defineTask(GEOFENCE_TASK, async ({ error }) => {
  if (error) return;
  const p = await currentPoint();
  if (p) await sendPoints([p]).catch(() => {});
});

/** Registers saved places with the OS (iOS watches up to 20 regions) so the server hears about crossings at once. */
export async function syncGeofences(places: { id: string; lat: number; lng: number; radius: number }[]) {
  try {
    if ((await trackingPermission()) !== 'granted') return;
    const regions = places.slice(0, 20).map((p) => ({ identifier: p.id, latitude: p.lat, longitude: p.lng, radius: Math.max(100, p.radius), notifyOnEnter: true, notifyOnExit: true }));
    if (regions.length === 0) {
      if (await Location.hasStartedGeofencingAsync(GEOFENCE_TASK)) await Location.stopGeofencingAsync(GEOFENCE_TASK);
      return;
    }
    await Location.startGeofencingAsync(GEOFENCE_TASK, regions);
  } catch {
    /* geofencing is a bonus on top of normal tracking */
  }
}

// ---- tell the server what this phone is doing, so the circle can tell "location off" from "just still" ----

export async function reportDeviceState() {
  try {
    const perm = await trackingPermission();
    const notif = await Notifications.getPermissionsAsync();
    const net = await Network.getNetworkStateAsync().catch(() => null);
    let saver = false;
    try {
      saver = await Battery.isLowPowerModeEnabledAsync();
    } catch {
      /* unknown */
    }
    await api.put('/v1/me/device-state', {
      location_perm: perm === 'granted' ? 'always' : perm === 'foreground-only' ? 'while_using' : perm,
      notifications: notif.status === 'granted',
      battery_saver: saver,
      network: net?.type ? String(net.type).toLowerCase() : '',
      app_version: String(Constants.expoConfig?.version ?? ''),
      os: `${Platform.OS} ${Device.osVersion ?? ''}`.trim(),
      model: Device.modelName ?? '',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      locale: Intl.DateTimeFormat().resolvedOptions().locale,
    });
  } catch {
    /* offline: the next foreground tries again */
  }
}
