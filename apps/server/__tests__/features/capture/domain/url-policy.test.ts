import { describe, expect, it } from 'vitest'
import { assertSafeUrl } from '@/features/capture/domain/url-policy'
import { isPrivateIp } from '@/shared/security/networkAddress'

describe('isPrivateIp', () => {
  it.each(['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.0.1', '169.254.169.254', '0.0.0.0', '::1', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:10.0.0.1'])(
    'flags private/loopback/link-local/ULA %s',
    (ip) => expect(isPrivateIp(ip)).toBe(true),
  )
  it.each(['8.8.8.8', '93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'])(
    'allows public %s',
    (ip) => expect(isPrivateIp(ip)).toBe(false),
  )

  // Additional bypass-hardening cases (case-insensitivity, trailing dot, bracketed IPv6,
  // remaining RFC1918 / shared-address / IPv4-mapped uppercase, full 172.x range).
  it.each([
    'LOCALHOST',
    'localhost.',
    '172.31.255.255',
    '172.20.10.1',
    '100.64.0.1', // RFC 6598 CGNAT shared address space
    '198.18.0.1', // RFC 2544 benchmarking
    '[::1]',
    '[fe80::1]',
    '::FFFF:127.0.0.1', // uppercase IPv4-mapped
    '::', // unspecified IPv6
  ])('flags additional internal/bypass case %s', (ip) => expect(isPrivateIp(ip)).toBe(true))

  it.each([
    '172.15.0.1', // just below the 172.16-31 private block
    '172.32.0.1', // just above the 172.16-31 private block
    '11.0.0.1', // adjacent to 10.0.0.0/8 but public
    '1.1.1.1',
  ])('allows adjacent-but-public %s', (ip) => expect(isPrivateIp(ip)).toBe(false))

  // SSRF regression: hex-form IPv4-mapped IPv6 — the form new URL()/dns actually emit.
  it.each([
    '::ffff:a9fe:a9fe', // 169.254.169.254 (cloud metadata)
    '::ffff:7f00:1', // 127.0.0.1 loopback
    '::ffff:0a00:0001', // 10.0.0.1 RFC1918
    '[::ffff:c0a8:0001]', // 192.168.0.1 bracketed
  ])('flags hex-form IPv4-mapped IPv6 %s', (ip) => expect(isPrivateIp(ip)).toBe(true))

  // Broader non-public ranges now covered by ipaddr.js classification (beyond RFC1918).
  it.each([
    '224.0.0.1', // IPv4 multicast
    '255.255.255.255', // IPv4 broadcast
    '240.0.0.1', // IPv4 reserved (240/4)
    'ff02::1', // IPv6 multicast
  ])('flags other non-public ranges %s', (ip) => expect(isPrivateIp(ip)).toBe(true))
})

describe('assertSafeUrl', () => {
  it('accepts a normal https URL', () => {
    expect(() => assertSafeUrl('https://example.com/page')).not.toThrow()
  })
  it('returns a parsed URL', () => {
    const url = assertSafeUrl('https://example.com/page?q=1')
    expect(url.hostname).toBe('example.com')
  })
  it.each([
    'file:///etc/passwd',
    'ftp://example.com',
    'http://localhost:8080',
    'http://127.0.0.1',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.1.2.3/internal',
    'http://user:pass@example.com',
  ])('rejects %s', (url) => expect(() => assertSafeUrl(url)).toThrow(/UNSAFE_URL|unsafe|blocked/i))

  // Additional bypass-hardening cases.
  it.each([
    'not a url',
    'javascript:alert(1)',
    'data:text/html,<script>1</script>',
    'gopher://example.com',
    'http://LOCALHOST/',
    'http://127.0.0.1.', // trailing-dot loopback
    'http://[::1]/',
    'http://[fe80::1]/',
    'http://user@example.com', // username only, no password
    'http://192.168.0.1',
    'http://[::ffff:169.254.169.254]/', // hex-mapped cloud metadata (URL normalizes to ::ffff:a9fe:a9fe)
    'http://[::ffff:127.0.0.1]/', // hex-mapped loopback
    'http://[::ffff:10.0.0.1]/', // hex-mapped RFC1918
  ])('rejects bypass attempt %s', (url) => expect(() => assertSafeUrl(url)).toThrow(/UNSAFE_URL|unsafe|blocked/i))
})
