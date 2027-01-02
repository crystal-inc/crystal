const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** "2 hours ago", "yesterday", "3 days ago"; from a week on, the day: "18 Dec", "18 Dec 2025". */
export function timeAgo(at: Date, now = new Date()): string {
  const past = Math.max(0, now.getTime() - at.getTime());
  const midnight = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(at)) / DAY);
  const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (days < 1)
    return past < HOUR
      ? relative.format(-Math.floor(past / 60_000), 'minute')
      : relative.format(-Math.floor(past / HOUR), 'hour');
  if (days < 7) return relative.format(-days, 'day');
  return at.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}
