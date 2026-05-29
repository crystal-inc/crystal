import { describe, expect, it } from 'vitest'
import { CaptureFailedError, UnsafeUrlError } from '../../../../src/features/capture/domain/capture.errors'
import { resolveAndAssertPublicHost } from '../../../../src/features/capture/domain/resolve-public-host'

describe('resolveAndAssertPublicHost', () => {
  it('passes when all resolved IPs are public', async () => {
    await expect(
      resolveAndAssertPublicHost('example.com', async () => [{ address: '93.184.216.34', family: 4 }]),
    ).resolves.toBeUndefined()
  })

  it('rejects when any resolved IP is private (DNS-rebinding guard)', async () => {
    await expect(
      resolveAndAssertPublicHost('evil.example', async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.1', family: 4 },
      ]),
    ).rejects.toThrow(/UNSAFE_URL|unsafe|blocked/i)
  })

  it('rejects when a resolved IPv6 is internal', async () => {
    await expect(
      resolveAndAssertPublicHost('evil6.example', async () => [{ address: '::1', family: 6 }]),
    ).rejects.toThrow(/UNSAFE_URL|unsafe|blocked/i)
  })

  it('rejects when DNS returns an IPv4-mapped private IPv6', async () => {
    await expect(
      resolveAndAssertPublicHost('rebind.example', async () => [{ address: '::ffff:169.254.169.254', family: 6 }]),
    ).rejects.toThrow(/UNSAFE_URL|unsafe|blocked/i)
  })

  it('maps a DNS failure to a typed capture error', async () => {
    const run = resolveAndAssertPublicHost('nope.invalid', async () => {
      throw new Error('ENOTFOUND')
    })
    await expect(run).rejects.toThrow(/CAPTURE_FAILED|capture/i)
    await expect(run).rejects.toBeInstanceOf(CaptureFailedError)
  })

  it('throws a typed UnsafeUrlError for the rebinding case', async () => {
    const run = resolveAndAssertPublicHost('evil.example', async () => [{ address: '10.0.0.1', family: 4 }])
    await expect(run).rejects.toBeInstanceOf(UnsafeUrlError)
  })

  it('rejects when DNS returns no addresses (no public IP to allow)', async () => {
    await expect(resolveAndAssertPublicHost('empty.example', async () => [])).rejects.toThrow(
      /UNSAFE_URL|unsafe|blocked|CAPTURE_FAILED|capture/i,
    )
  })
})
