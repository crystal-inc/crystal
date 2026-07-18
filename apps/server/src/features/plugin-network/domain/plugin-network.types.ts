import type { PluginNetworkClaims } from '@repo/api-contracts'

export type PluginNetworkTokenError =
  | { readonly kind: 'TokenMalformed' }
  | { readonly kind: 'TokenSignatureInvalid' }
  | { readonly kind: 'TokenExpired' }
  | { readonly kind: 'TokenRevoked' }
  | { readonly kind: 'TokenReplayed' }

export type PluginNetworkBrokerError =
  | PluginNetworkTokenError
  | { readonly kind: 'OriginDenied' }
  | { readonly kind: 'MethodDenied' }
  | { readonly kind: 'RequestTooLarge' }
  | { readonly kind: 'DnsFailure' }
  | { readonly kind: 'AddressDenied' }
  | { readonly kind: 'RedirectDenied' }
  | { readonly kind: 'ResponseTooLarge' }
  | { readonly kind: 'TransportFailure' }

export interface PluginNetworkRequest {
  readonly token: string
  readonly url: string
  readonly method: string
  readonly headers: Readonly<Record<string, string>>
  readonly body?: Uint8Array
  readonly signal?: AbortSignal
}

export type PluginNetworkResult =
  | {
      readonly ok: true
      readonly response: {
        readonly status: number
        readonly headers: Readonly<Record<string, string>>
        readonly body: Uint8Array
      }
    }
  | { readonly ok: false; readonly error: PluginNetworkBrokerError }

export type PluginNetworkTokenResult =
  | { readonly ok: true; readonly claims: PluginNetworkClaims }
  | { readonly ok: false; readonly error: PluginNetworkTokenError }
