export function ago(iso: string | undefined | null): string {
  if (!iso) return 'never';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export const kmh = (ms: number) => Math.round(ms * 3.6);

export function motion(speed: number): string {
  if (speed > 5) return `Driving · ${kmh(speed)} km/h`;
  if (speed > 0.7) return `Walking · ${kmh(speed)} km/h`;
  return 'Not moving';
}
