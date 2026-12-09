import { useSettings } from '@/store/settings';

const KM_PER_MILE = 1.609344;

/** Distance in the person's units: "850 m" / "12.4 km" or "0.5 mi" / "7.7 mi". */
export function formatDistance(meters: number, units: 'metric' | 'imperial' = useSettings.getState().units): string {
  if (units === 'imperial') {
    const mi = meters / 1000 / KM_PER_MILE;
    return mi < 0.1 ? `${Math.round(meters * 3.281)} ft` : `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
  }
  return meters >= 1000 ? `${meters >= 10000 ? Math.round(meters / 1000) : (meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
}

/** Speed from metres per second. */
export function formatSpeed(ms: number, units: 'metric' | 'imperial' = useSettings.getState().units): string {
  return units === 'imperial' ? `${Math.round((ms * 3.6) / KM_PER_MILE)} mph` : `${Math.round(ms * 3.6)} km/h`;
}

/** "4 min", "1 h 20 min" for a number of seconds. */
export function formatEta(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}
