import { lookup } from 'node:dns/promises'
import { CaptureFailedError, UnsafeUrlError } from './capture.errors'
import { isPrivateIp } from '../../../shared/security/networkAddress'

export interface ResolvedAddress {
  address: string
  family: number
}

export type HostLookup = (host: string) => Promise<ResolvedAddress[]>

const defaultLookup: HostLookup = (host) => lookup(host, { all: true })

/**
 * Resolves a hostname and throws UnsafeUrlError if ANY resolved IP is private/internal, or if the
 * host resolves to no addresses (nothing public to vouch for). DNS lookup failures map to a typed
 * CaptureFailedError. Lookup is injectable so tests stay deterministic without real DNS.
 *
 * This is the runtime/DNS-rebinding layer that complements the structural assertSafeUrl pre-check.
 */
export async function resolveAndAssertPublicHost(
  host: string,
  doLookup: HostLookup = defaultLookup,
): Promise<void> {
  let addresses: ResolvedAddress[]
  try {
    addresses = await doLookup(host)
  } catch (err) {
    throw new CaptureFailedError(`capture failed: DNS resolution failed for ${host}: ${(err as Error).message}`)
  }
  if (addresses.length === 0) {
    throw new UnsafeUrlError(`unsafe URL (host ${host} resolved to no addresses)`)
  }
  for (const { address } of addresses) {
    if (isPrivateIp(address)) {
      throw new UnsafeUrlError(`unsafe URL (host ${host} resolves to private IP ${address})`)
    }
  }
}
