import { asValue, createContainer } from 'awilix'
import { describe, expect, it } from 'vitest'
import { registerPluginNetworkModule } from '@/features/plugin-network/plugin-network.module'
import type { PluginNetworkGrantStatusPort } from '@/features/plugin-network/domain/ports/plugin-network-grant-status.port'

describe('plugin network module', () => {
  it('wires the hexagonal broker ports and application use case', () => {
    const container = createContainer()
    const grants: PluginNetworkGrantStatusPort = { isActive: () => true }
    container.register({
      pluginNetworkGrantStatus: asValue(grants),
      secretsProvider: asValue({
        get: () => Buffer.from(new Uint8Array(32).fill(7)).toString('base64url'),
        require: () => Buffer.from(new Uint8Array(32).fill(7)).toString('base64url'),
      }),
    })

    registerPluginNetworkModule(container)

    const scope = container.createScope()
    for (const key of [
      'pluginNetworkNonceStore',
      'pluginNetworkTokenService',
      'pluginNetworkResolver',
      'pluginNetworkTransport',
      'brokerNetworkRequestUseCase',
    ]) {
      expect(() => scope.resolve(key)).not.toThrow()
    }
  })
})
