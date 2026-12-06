import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { api } from './api';
import { realtime } from './realtime';
import type { Point } from '@/types';

export const LOCATION_TASK = 'within-background-location';

async function toPoint(l: Location.LocationObject): Promise<Point> {
  let battery = -1;
  let charging = false;
  try {
    battery = Math.round((await Battery.getBatteryLevelAsync()) * 100);
    const st = await Battery.getBatteryStateAsync();
    charging = st === Battery.BatteryState.CHARGING || st === Battery.BatteryState.FULL;
  } catch {
    /* unknown */
  }
  const speed = Math.max(0, l.coords.speed ?? 0);
  return {
    ts: new Date(l.timestamp).toISOString(),
    lat: l.coords.latitude,
    lng: l.coords.longitude,
    accuracy: l.coords.accuracy ?? 0,
    speed,
    heading: Math.max(0, l.coords.heading ?? 0),
    battery,
    charging,
    activity: speed > 5 ? 'driving' : speed > 0.7 ? 'walking' : 'still',
  };
}

/** Sends points over the live socket when it is open, otherwise over REST (also used from the background task). */
export async function sendPoints(points: Point[]) {
  if (points.length === 0) return;
  if (realtime.send('loc', { points })) return;
  await api.post('/v1/location', { points });
}

// Runs even when the app is closed or backgrounded (iOS relaunches it for significant movement).
TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
  if (error) return;
  const { locations } = (data ?? {}) as { locations?: Location.LocationObject[] };
  if (!locations?.length) return;
  try {
    await sendPoints(await Promise.all(locations.map(toPoint)));
  } catch {
    /* the next batch will retry; points are small */
  }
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

export async function startTracking() {
  const state = await trackingPermission();
  if (state !== 'granted') return state;
  if (!(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK))) {
    await Location.startLocationUpdatesAsync(LOCATION_TASK, {
      accuracy: Location.Accuracy.Balanced,
      distanceInterval: 20, // metres
      timeInterval: 15_000,
      deferredUpdatesInterval: 15_000,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      activityType: Location.ActivityType.Other,
      foregroundService: {
        notificationTitle: 'Within is sharing your location',
        notificationBody: 'Your circles can see you are safe.',
        notificationColor: '#a63d60',
      },
    });
  }
  return state;
}

export async function stopTracking() {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
}

/** A single fresh reading, used to centre the map and to drop "this place" pins. */
export async function currentPoint(): Promise<Point | null> {
  try {
    const l = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return await toPoint(l);
  } catch {
    return null;
  }
}
