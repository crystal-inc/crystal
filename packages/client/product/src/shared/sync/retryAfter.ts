/** The longest wait a server or intermediary can impose; 2× the backoff cap. */
export const MAX_RETRY_AFTER_MS = 60_000;

const DAY = '(Mon|Tue|Wed|Thu|Fri|Sat|Sun)';
const LONG_DAY = '(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)';
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const MONTH = `(${MONTHS.join('|')})`;
const TIME = '(\\d{2}):(\\d{2}):(\\d{2})';

const DELAY_SECONDS = /^\d+$/;
const IMF_FIXDATE = new RegExp(
  `^${DAY}, (\\d{2}) ${MONTH} (\\d{4}) ${TIME} GMT$`,
);
const RFC_850 = new RegExp(
  `^${LONG_DAY}, (\\d{2})-${MONTH}-(\\d{2}) ${TIME} GMT$`,
);
const ASCTIME = new RegExp(`^${DAY} ${MONTH} ([ \\d]\\d) ${TIME} (\\d{4})$`);

type DateFields = Readonly<{
  year: number;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
}>;

function utcMs(fields: DateFields): number | null {
  const month = MONTHS.indexOf(fields.month as (typeof MONTHS)[number]);
  const day = Number(fields.day.trim());
  const hour = Number(fields.hour);
  const minute = Number(fields.minute);
  const second = Number(fields.second);
  if (hour > 23 || minute > 59 || second > 60) return null;
  const ms = Date.UTC(fields.year, month, day, hour, minute, second);
  const date = new Date(ms);
  // Rejects a day the month does not have (31 Nov, 29 Feb 1994).
  if (date.getUTCMonth() !== month || date.getUTCDate() !== day) return null;
  return ms;
}

// RFC 9110 §5.6.7: a two-digit year more than 50 years ahead is in the past.
function rfc850Year(twoDigits: number, nowMs: number): number {
  const current = new Date(nowMs).getUTCFullYear();
  let year = current - (current % 100) + twoDigits;
  if (year > current + 50) year -= 100;
  else if (year <= current - 50) year += 100;
  return year;
}

function httpDateMs(value: string, nowMs: number): number | null {
  const imf = IMF_FIXDATE.exec(value);
  if (imf)
    return utcMs({
      day: imf[2]!,
      month: imf[3]!,
      year: Number(imf[4]),
      hour: imf[5]!,
      minute: imf[6]!,
      second: imf[7]!,
    });
  const rfc850 = RFC_850.exec(value);
  if (rfc850)
    return utcMs({
      day: rfc850[2]!,
      month: rfc850[3]!,
      year: rfc850Year(Number(rfc850[4]), nowMs),
      hour: rfc850[5]!,
      minute: rfc850[6]!,
      second: rfc850[7]!,
    });
  const asctime = ASCTIME.exec(value);
  if (asctime)
    return utcMs({
      month: asctime[2]!,
      day: asctime[3]!,
      hour: asctime[4]!,
      minute: asctime[5]!,
      second: asctime[6]!,
      year: Number(asctime[7]),
    });
  return null;
}

/**
 * The wait a `Retry-After` value asks for (RFC 9110 §10.2.3), clamped to
 * `MAX_RETRY_AFTER_MS`; `null` when absent or malformed. Never `Date.parse`:
 * it reads asctime in local time.
 */
export function parseRetryAfter(
  value: string | null,
  nowMs: number,
  maximumMs = MAX_RETRY_AFTER_MS,
): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (DELAY_SECONDS.test(trimmed))
    return Math.min(Number(trimmed) * 1000, maximumMs);
  const date = httpDateMs(trimmed, nowMs);
  if (date === null) return null;
  return Math.min(Math.max(0, date - nowMs), maximumMs);
}
