import type { NonceStorePort } from '../../domain/ports/nonce-store.port'

/** Process-local replay guard. A distributed deployment replaces this port with shared storage. */
export function createMemoryNonceStoreAdapter(): NonceStorePort {
  const entries = new Map<string, number>()
  return Object.freeze({
    consume(key: string, expiresAt: number, now: number): boolean {
      for (const [stored, expiry] of entries) if (expiry <= now) entries.delete(stored)
      if (entries.has(key)) return false
      entries.set(key, expiresAt)
      return true
    },
  })
}
