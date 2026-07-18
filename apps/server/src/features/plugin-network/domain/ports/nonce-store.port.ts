export interface NonceStorePort {
  consume(key: string, expiresAt: number, now: number): boolean
}
