import type { PluginNetworkClaims } from '@repo/api-contracts'

export const pluginNetworkClaims: PluginNetworkClaims = {
  version: 1,
  audience: 'glaze-plugin-network',
  userId: 'user-1',
  sessionId: 'session-1',
  pluginId: 'example.plugin',
  artifactDigest: 'a'.repeat(64),
  origins: ['https://api.example.com', 'https://cdn.example.com'],
  methods: ['GET', 'POST'],
  requestHeaders: ['content-type', 'x-request-id'],
  maxRequestBytes: 32,
  maxResponseBytes: 64,
  timeoutMs: 5_000,
  expiresAt: 2_000,
  nonce: 'abcdefghijklmnopqrstuv',
}
