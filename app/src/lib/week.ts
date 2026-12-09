/** Monday 00:00 local time, `back` weeks ago. */
export function weekStart(back = 0): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - back * 7);
  return d;
}

export function weekLabel(back: number): string {
  if (back === 0) return 'This week';
  if (back === 1) return 'Last week';
  const a = weekStart(back);
  const b = new Date(a);
  b.setDate(b.getDate() + 6);
  const f = (d: Date) => d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  return `${f(a)} - ${f(b)}`;
}
