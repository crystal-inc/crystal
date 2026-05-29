import { UnsafeUrlError } from './capture.errors'

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])

/**
 * True for loopback / private (RFC1918) / link-local (incl. cloud metadata) / CGNAT /
 * benchmarking / unspecified / IPv6 equivalents.
 *
 * Pure: string in, bool out. The IPv6 matching is pragmatic (prefix-based), not a full IP
 * library — acceptable for v1. Callers must normalize bracketed hosts; we additionally strip
 * brackets and a single trailing dot defensively.
 */
export function isPrivateIp(host: string): boolean {
  const h = host
    .toLowerCase()
    .replace(/^\[|\]$/g, '') // strip IPv6 brackets
    .replace(/\.$/, '') // strip a single FQDN trailing dot (e.g. "127.0.0.1.")
  if (h === 'localhost') return true
  // IPv6 (incl. IPv4-mapped ::ffff:a.b.c.d)
  if (h.includes(':')) {
    if (h === '::1' || h === '::') return true
    const mapped = h.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/)
    if (mapped) return isPrivateIp(mapped[1]!)
    // IPv4-mapped in HEX form — this is what `new URL()` and `dns.lookup` actually emit
    // (e.g. ::ffff:169.254.169.254 -> ::ffff:a9fe:a9fe). Reconstruct the embedded IPv4.
    const hexMapped = h.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
    if (hexMapped) {
      const hi = parseInt(hexMapped[1]!, 16)
      const lo = parseInt(hexMapped[2]!, 16)
      return isPrivateIp(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`)
    }
    if (/^fe[89ab]/.test(h)) return true // fe80::/10 link-local
    if (/^f[cd]/.test(h)) return true // fc00::/7 ULA
    return false
  }
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!m) return false
  const a = Number(m[1])
  const b = Number(m[2])
  if (a === 127 || a === 10 || a === 0) return true
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 168) return true // 192.168.0.0/16 RFC1918
  if (a === 169 && b === 254) return true // 169.254.0.0/16 link-local + cloud metadata
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 CGNAT (RFC6598)
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18.0.0/15 benchmarking (RFC2544)
  return false
}

/**
 * Structural pre-check: protocol allowlist, no embedded creds, literal-IP private ranges, localhost.
 *
 * NOTE: first layer only — the adapter MUST additionally call resolveAndAssertPublicHost (DNS can
 * resolve a public hostname to a private IP) and re-validate on every redirect.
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
