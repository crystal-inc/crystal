import type { PluginNetworkClaims } from '@repo/api-contracts'
import { authorizeNetworkUrl } from '@glaze/plugin-runtime'
import { isPublicAddress } from '../../../shared/security/networkAddress'
import type { NetworkResolverPort } from '../domain/ports/network-resolver.port'
import type {
  NetworkTransportPort,
  NetworkTransportResponse,
} from '../domain/ports/network-transport.port'
import type { PluginNetworkTokenPort } from '../domain/ports/plugin-network-token.port'
import type {
  PluginNetworkRequest,
  PluginNetworkResult,
} from '../domain/plugin-network.types'

const FORBIDDEN_REQUEST_HEADERS = new Set([
  'cookie',
  'host',
  'connection',
  'content-length',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
])
const RESPONSE_HEADERS = new Set([
  'cache-control',
  'content-language',
  'content-type',
  'etag',
  'last-modified',
])
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export type BrokerNetworkRequestUseCase = (
  input: PluginNetworkRequest,
) => Promise<PluginNetworkResult>

export function createBrokerNetworkRequestUseCase(options: {
  readonly tokens: PluginNetworkTokenPort
  readonly resolver: NetworkResolverPort
  readonly transport: NetworkTransportPort
  readonly maxRedirects?: number
}): BrokerNetworkRequestUseCase {
  const maxRedirects = options.maxRedirects ?? 5
  return async (input) => {
    const authorization = options.tokens.consume(input.token)
    if (!authorization.ok) return authorization
    const claims = authorization.claims
    if (!claims.methods.includes(input.method as never)) {
      return { ok: false, error: { kind: 'MethodDenied' } }
    }
    if ((input.body?.byteLength ?? 0) > claims.maxRequestBytes) {
      return { ok: false, error: { kind: 'RequestTooLarge' } }
    }

    let method = input.method
    let body = input.body?.slice()
    let headers = allowedRequestHeaders(input.headers, claims)
    let target = input.url
    for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
      const authorized = authorizeNetworkUrl(target, claims.origins)
      if (!authorized.ok) return { ok: false, error: { kind: 'OriginDenied' } }
      const url = authorized.value
      let addresses: readonly string[]
      try {
        addresses = await options.resolver.resolve(url.hostname)
      } catch {
        return { ok: false, error: { kind: 'DnsFailure' } }
      }
      if (addresses.length === 0) return { ok: false, error: { kind: 'DnsFailure' } }
      if (addresses.some((address) => !isPublicAddress(address))) {
        return { ok: false, error: { kind: 'AddressDenied' } }
      }
      let response: NetworkTransportResponse
      try {
        response = await options.transport.request({
          url,
          address: addresses[0]!,
          method,
          headers,
          body,
          maxResponseBytes: claims.maxResponseBytes,
          timeoutMs: claims.timeoutMs,
          signal: input.signal,
        })
      } catch {
        return { ok: false, error: { kind: 'TransportFailure' } }
      }
      if (response.body.byteLength > claims.maxResponseBytes) {
        return { ok: false, error: { kind: 'ResponseTooLarge' } }
      }
      if (!REDIRECT_STATUSES.has(response.status)) {
        return {
          ok: true,
          response: {
            status: response.status,
            headers: allowedResponseHeaders(response.headers),
            body: response.body.slice(),
          },
        }
      }
      const location = response.headers.location
      if (!location || redirects === maxRedirects) {
        return { ok: false, error: { kind: 'RedirectDenied' } }
      }
      try {
        target = new URL(location, url).href
      } catch {
        return { ok: false, error: { kind: 'RedirectDenied' } }
      }
      if (response.status === 301 || response.status === 302 || response.status === 303) {
        method = 'GET'
        body = undefined
        headers = withoutEntityHeaders(headers)
      }
    }
    return { ok: false, error: { kind: 'RedirectDenied' } }
  }
}

function allowedRequestHeaders(
  input: Readonly<Record<string, string>>,
  claims: PluginNetworkClaims,
): Readonly<Record<string, string>> {
  const allowed = new Set(claims.requestHeaders)
  const output: Record<string, string> = Object.create(null) as Record<string, string>
  for (const [rawName, value] of Object.entries(input)) {
    const name = rawName.toLowerCase()
    if (
      allowed.has(name) &&
      !FORBIDDEN_REQUEST_HEADERS.has(name) &&
      /^[a-z0-9-]+$/.test(name)
    ) {
      output[name] = value
    }
  }
  return Object.freeze(output)
}

function withoutEntityHeaders(
  input: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(input).filter(
        ([name]) => name !== 'content-type' && name !== 'content-encoding',
      ),
    ),
  )
}

function allowedResponseHeaders(
  input: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string>> {
  const output: Record<string, string> = Object.create(null) as Record<string, string>
  for (const [rawName, value] of Object.entries(input)) {
    const name = rawName.toLowerCase()
    if (value !== undefined && RESPONSE_HEADERS.has(name)) output[name] = value
  }
  return Object.freeze(output)
}
