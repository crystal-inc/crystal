import { normalizeBrowserUrl } from '@/platform/BrowserHost';

/** Interpret the address bar while preserving the host's HTTP(S)-only policy. */
export function resolveBrowserInput(input: string): string | null {
  const value = input.trim();
  if (!value) return null;

  // Local development addresses and literal IPs default to HTTP.
  if (
    /^(?:localhost|(?:[\w-]+\.)+localhost|\[[\da-f:]+\]|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?(?:[/?#]|$)/i.test(
      value,
    )
  )
    return normalizeBrowserUrl(`http://${value}`);

  // Explicit addresses and privileged protocols must pass the existing policy.
  // Search operators such as "site:" are ordinary query text.
  if (
    /^(?:[a-z][a-z\d+.-]*:\/\/|(?:https?|file|javascript|data|about|blob|tauri|asset|mailto|tel):)/i.test(
      value,
    )
  )
    return normalizeBrowserUrl(value);

  if (!/\s/.test(value)) {
    let address: URL | undefined;
    try {
      address = new URL(`https://${value}`);
    } catch {
      // Text that cannot be a bare address is a search query.
    }
    if (address?.hostname.includes('.'))
      return normalizeBrowserUrl(address.href);
  }

  const search = new URL('https://www.google.com/search');
  search.searchParams.set('q', value);
  return search.href;
}
