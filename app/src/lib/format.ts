import type { IconName } from '@/components/ui';

export function ago(iso: string | undefined | null): string {
  if (!iso) return 'never';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const dayLabel = (d: Date) => d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });

/** "Since 3:12 pm", or with the weekday when it was not today. */
export function since(iso: string): string {
  const d = new Date(iso);
  const today = d.toDateString() === new Date().toDateString();
  return `Since ${today ? '' : d.toLocaleDateString([], { weekday: 'short' }) + ' '}${clock(iso)}`;
}

export function duration(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${d} day${d > 1 ? 's' : ''}, ${h % 24} hrs`;
}

export const kmh = (ms: number) => Math.round(ms * 3.6);
export const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);

/** metres per second (25 km/h): below this a person is not treated as being on the road */
export const ROAD_SPEED = 7;

export function motion(speed: number): string {
  // only real road speed is named (a driver or a passenger: the phone cannot tell); walking and running say nothing
  if (speed >= ROAD_SPEED) return `On the road · ${kmh(speed)} km/h`;
  return 'Not moving';
}

export const PLACE_ICONS = ['home', 'work', 'school', 'gym', 'shop', 'park', 'food', 'pin'] as const;

export function placeIcon(icon?: string): IconName {
  const map: Record<string, IconName> = { home: 'home', work: 'briefcase', school: 'school', gym: 'barbell', shop: 'cart', park: 'leaf', food: 'restaurant', pin: 'location' };
  return map[icon ?? 'pin'] ?? 'location';
}
