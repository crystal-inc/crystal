import { expect, it } from 'vitest';
import { timeAgo } from '@/shared/timeAgo';

const now = new Date(2026, 11, 30, 9, 0);
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

it.each([
  ['a clock ahead of ours', new Date(2026, 11, 30, 9, 5), 0, 'minute'],
  ['minutes', new Date(2026, 11, 30, 8, 20), -40, 'minute'],
  ['hours', new Date(2026, 11, 30, 6, 30), -2, 'hour'],
  ['last night, by the calendar', new Date(2026, 11, 29, 23, 0), -1, 'day'],
  ['days', new Date(2026, 11, 24, 23, 0), -6, 'day'],
] as const)('says %s', (_name, at, value, unit) => {
  expect(timeAgo(at, now)).toBe(relative.format(value, unit));
});

it('names the day from a week on, with the year when it is another', () => {
  expect(timeAgo(new Date(2026, 11, 23), now)).not.toContain('2026');
  expect(timeAgo(new Date(2025, 11, 23), now)).toContain('2025');
});
