/**
 * A mailto: link to `to`, with any non-empty headers (subject, body) encoded
 * as RFC 6068 asks: percent-encoded, so a space is %20 and never `+`, which
 * mail apps would show as a plus.
 */
export function mailtoHref(
  to: string,
  headers: Readonly<{ subject?: string; body?: string }> = {},
): string {
  const query = Object.entries(headers)
    .filter(([, value]) => value)
    .map(([name, value]) => `${name}=${encodeURIComponent(value as string)}`)
    .join('&');
  return query ? `mailto:${to}?${query}` : `mailto:${to}`;
}
