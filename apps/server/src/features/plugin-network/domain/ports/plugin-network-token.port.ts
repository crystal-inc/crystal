import type { PluginNetworkClaims } from '@repo/api-contracts'
import type { PluginNetworkTokenResult } from '../plugin-network.types'

export interface PluginNetworkTokenPort {
  issue(claims: PluginNetworkClaims): string
  consume(token: string): PluginNetworkTokenResult
}
