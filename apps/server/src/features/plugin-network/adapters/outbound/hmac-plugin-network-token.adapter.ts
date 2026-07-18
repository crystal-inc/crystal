import { createHmac, timingSafeEqual } from 'node:crypto'
import {
  pluginNetworkClaimsSchema,
  type PluginNetworkClaims,
} from '@repo/api-contracts'
import { parseExactNetworkOrigin } from '@glaze/plugin-runtime'
import type { NonceStorePort } from '../../domain/ports/nonce-store.port'
import type { PluginNetworkGrantStatusPort } from '../../domain/ports/plugin-network-grant-status.port'
import type { PluginNetworkTokenPort } from '../../domain/ports/plugin-network-token.port'
import type { PluginNetworkTokenResult } from '../../domain/plugin-network.types'

const MAX_TOKEN_LIFETIME_MS = 5 * 60 * 1_000
const PLUGIN_ID_PATTERN = /^(?=.{3,128}$)[a-z0-9]+(?:[.-][a-z0-9]+)+$/

export function createHmacPluginNetworkTokenAdapter(options: {
  readonly secret: Uint8Array
  readonly now?: () => number
  readonly nonces: NonceStorePort
  readonly grants: PluginNetworkGrantStatusPort
}): PluginNetworkTokenPort {
  if (options.secret.byteLength < 32) {
    throw new Error('plugin network token secret must contain at least 32 bytes')
  }
  const secret = options.secret.slice()
  const now = options.now ?? Date.now
  const sign = (payload: string): Uint8Array =>
    createHmac('sha256', secret).update(payload).digest()

  return Object.freeze({
    issue(input: PluginNetworkClaims): string {
      const claims = pluginNetworkClaimsSchema.parse(input)
      const timestamp = now()
      if (
        !PLUGIN_ID_PATTERN.test(claims.pluginId) ||
        claims.expiresAt <= timestamp ||
        claims.expiresAt > timestamp + MAX_TOKEN_LIFETIME_MS ||
        new Set(claims.origins).size !== claims.origins.length ||
        claims.origins.some((origin) => !parseExactNetworkOrigin(origin).ok)
      ) {
        throw new Error('invalid plugin network capability claims')
      }
      const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url')
      return `${payload}.${Buffer.from(sign(payload)).toString('base64url')}`
    },
    consume(token: string): PluginNetworkTokenResult {
      const parts = token.split('.')
      if (parts.length !== 2 || !parts[0] || !parts[1]) {
        return { ok: false, error: { kind: 'TokenMalformed' } }
      }
      let received: Uint8Array
      try {
        received = Buffer.from(parts[1], 'base64url')
      } catch {
        return { ok: false, error: { kind: 'TokenMalformed' } }
      }
      const expected = sign(parts[0])
      if (received.byteLength !== expected.byteLength || !timingSafeEqual(received, expected)) {
        return { ok: false, error: { kind: 'TokenSignatureInvalid' } }
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'))
      } catch {
        return { ok: false, error: { kind: 'TokenMalformed' } }
      }
      const validated = pluginNetworkClaimsSchema.safeParse(parsed)
      if (!validated.success) return { ok: false, error: { kind: 'TokenMalformed' } }
      const timestamp = now()
      if (validated.data.expiresAt <= timestamp) {
        return { ok: false, error: { kind: 'TokenExpired' } }
      }
      if (!options.grants.isActive(validated.data)) {
        return { ok: false, error: { kind: 'TokenRevoked' } }
      }
      const nonceKey = `${validated.data.userId}\0${validated.data.sessionId}\0${validated.data.nonce}`
      if (!options.nonces.consume(nonceKey, validated.data.expiresAt, timestamp)) {
        return { ok: false, error: { kind: 'TokenReplayed' } }
      }
      return { ok: true, claims: validated.data }
    },
  })
}
