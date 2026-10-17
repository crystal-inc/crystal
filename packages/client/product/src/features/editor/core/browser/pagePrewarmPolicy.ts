/**
 * Query and fragment parameter names that carry a credential or a one-time grant. A prewarm
 * loads the page a second time; for such an address that second load may spend the grant
 * (a sign-in code, a password reset, an invite) or replay it to the server.
 */
const SECRET_PARAMETERS = new Set([
  'token',
  'code',
  'sig',
  'signature',
  'otp',
  'key',
  'auth',
  'session',
  'reset',
  'magic',
  'invite',
]);

/**
 * Whether Insert page may load `url` ahead of the click — a second, hidden load of a page the
 * user only visited. It may when the address is an ordinary public web page:
 * - `http:` or `https:`;
 * - not on this machine or the local network: not `localhost` (or a `.localhost` name), not a
 *   `.local` name, and not an IP literal in a loopback, private, link-local, carrier-grade NAT
 *   or unspecified range (IPv4, IPv6, or IPv4-mapped IPv6);
 * - no query or fragment parameter named like a credential or a one-time grant (see
 *   `SECRET_PARAMETERS`; `access_token`, `apiKey` and `session-id` count too).
 * Anything else is captured only when the user clicks.
 *
 * Not covered: whether the page was reached by a form POST. A hidden load is always a GET of
 * the address, so it never resubmits the form, but the guest does not report how a document
 * was reached, so a page that only makes sense after one is prewarmed like any other.
 */
export function pagePrewarmAllowed(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (isLocalHost(url.hostname)) return false;
  for (const name of url.searchParams.keys())
    if (namesSecret(name)) return false;
  const fragment = url.hash.slice(1);
  if (fragment.includes('='))
    for (const name of new URLSearchParams(fragment).keys())
      if (namesSecret(name)) return false;
  return true;
}

/** `name` split into words — `access_token`, `apiKey`, `session-id` — any of them a secret. */
function namesSecret(name: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/);
  return words.some((word) => SECRET_PARAMETERS.has(word));
}

function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === 'local' || host.endsWith('.local')) return true;
  if (host.startsWith('[') && host.endsWith(']'))
    return isLocalIpv6(host.slice(1, -1));
  const ipv4 = parseIpv4(host);
  return ipv4 ? isLocalIpv4(ipv4) : false;
}

/** A dotted-quad, as `URL` normalizes every IPv4 spelling to; `null` for a name. */
function parseIpv4(host: string): number[] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? +part : NaN));
  return octets.every((octet) => octet >= 0 && octet <= 255) ? octets : null;
}

function isLocalIpv4([a, b]: number[]): boolean {
  return (
    a === 0 || // unspecified, "this network"
    a === 10 ||
    a === 127 ||
    (a === 100 && b! >= 64 && b! <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) ||
    (a === 172 && b! >= 16 && b! <= 31) ||
    (a === 192 && b === 168)
  );
}

function isLocalIpv6(address: string): boolean {
  // `URL` prints IPv6 compressed and lower-case, and an IPv4-mapped address as `::ffff:hhhh:hhhh`.
  if (address === '::' || address === '::1') return true;
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(address);
  if (mapped) {
    const high = parseInt(mapped[1]!, 16);
    const low = parseInt(mapped[2]!, 16);
    return isLocalIpv4([high >> 8, high & 0xff, low >> 8, low & 0xff]);
  }
  const first = parseInt(address.split(':')[0] || '0', 16);
  return (
    (first & 0xfe00) === 0xfc00 || // unique local, fc00::/7
    (first & 0xffc0) === 0xfe80 // link-local, fe80::/10
  );
}
