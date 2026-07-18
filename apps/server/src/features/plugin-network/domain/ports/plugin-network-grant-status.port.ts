import type { PluginNetworkClaims } from '@repo/api-contracts'

/** Server-authoritative installation/session grant lookup used during token consumption. */
export interface PluginNetworkGrantStatusPort {
  isActive(claims: PluginNetworkClaims): boolean
}
