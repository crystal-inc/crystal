import { normalizeBrowserUrl } from '@/platform/BrowserHost';
import { KNOWN_TOP_LEVEL_DOMAINS } from './knownTopLevelDomains';

/** Classify a whole palette query as an address, without converting ordinary text to search. */
export function detectBrowserUrl(input: string): string | null {
  const value = input.trim();
  if (!value || /[\s\\\p{Cc}]/u.test(value)) return null;
  const explicit = /^https?:\/\//i.test(value);
  const candidate = explicit
    ? value
    : value.startsWith('//')
      ? 'https:' + value
      : 'https://' + value;
  try {
    const url = new URL(candidate);
    if (url.username || url.password) return null;
    if (explicit) return normalizeBrowserUrl(url.href);
    const hostname = url.hostname.replace(/\.$/, '');
    const authority =
      candidate.slice(candidate.indexOf('://') + 3).split(/[/?#]/, 1)[0] ?? '';
    const inputHost = authority.replace(/:\d+$/, '');
    const ipv6 = hostname.startsWith('[');
    const ipv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname);
    // URL accepts abbreviated and hexadecimal IPv4; don't mistake version numbers for addresses.
    if (ipv4 && !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(inputHost)) return null;
    if (
      !ipv6 &&
      (hostname.length > 253 ||
        !hostname
          .split('.')
          .every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label)))
    )
      return null;
    const local =
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      ipv4 ||
      ipv6;
    if (!local) {
      const labels = hostname.split('.');
      if (
        labels.length < 2 ||
        !KNOWN_TOP_LEVEL_DOMAINS.has(labels.at(-1) ?? '')
      )
        return null;
    }
    if (local)
      return normalizeBrowserUrl(
        'http://' + (value.startsWith('//') ? value.slice(2) : value),
      );
    return normalizeBrowserUrl(url.href);
  } catch {
    return null;
  }
}
