import ipaddr from 'ipaddr.js'
import { UnsafeUrlError } from './capture.errors'

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])

/**
 * True for any IP that is NOT a normal public unicast address — i.e. loopback, private
 * (RFC1918), link-local (incl. the cloud-metadata 169.254.169.254), CGNAT, unique-local,
 * multicast, broadcast, unspecified, and every reserved range — for both IPv4 and IPv6
 * (IPv4-mapped IPv6 such as `::ffff:a.b.c.d` / `::ffff:HHHH:HHHH` is unwrapped first).
 *
 * Pure: string in, bool out. Backed by `ipaddr.js` range classification rather than a
 * hand-maintained allowlist, so the full set of non-public ranges is covered. A non-IP
 * hostname returns false here — those are guarded at runtime by `resolveAndAssertPublicHost`,
 * which resolves the hostname and re-checks every resulting IP through this function.
 */
export function isPrivateIp(host: string): boolean {
  const h = host
    .toLowerCase()
    .replace(/^\[|\]$/g, '') // strip IPv6 brackets
    .replace(/\.$/, '') // strip a single FQDN trailing dot (e.g. "127.0.0.1.")
  if (h === 'localhost') return true
  if (!ipaddr.isValid(h)) return false // a hostname, not an IP literal — DNS resolver guards it

  const parsed = ipaddr.parse(h)
  // Unwrap IPv4-mapped IPv6 to classify the embedded IPv4 (the WHATWG URL parser and dns.lookup
  // emit these in hex form, e.g. ::ffff:a9fe:a9fe for 169.254.169.254).
  const addr =
    parsed.kind() === 'ipv6' && (parsed as ipaddr.IPv6).isIPv4MappedAddress()
      ? (parsed as ipaddr.IPv6).toIPv4Address()
      : parsed

  // Allow ONLY ordinary public unicast addresses; treat every other range as unsafe.
  return addr.range() !== 'unicast'
}

/**
 * Structural pre-check: protocol allowlist, no embedded credentials, literal-IP non-public
 * ranges, localhost.
 *
 * NOTE: first layer only — the capture adapter MUST additionally call
 * `resolveAndAssertPublicHost` (a public hostname can resolve to a private IP) and re-validate
 * on every redirect.
 */
export function assertSafeUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new UnsafeUrlError(`unsafe URL (unparseable): ${raw}`)
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new UnsafeUrlError(`unsafe URL (protocol ${url.protocol}): ${raw}`)
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError('unsafe URL (embedded credentials)')
  }
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isPrivateIp(host)) {
    throw new UnsafeUrlError(`unsafe URL (blocked host ${host})`)
  }
  return url
}
