import { asFunction, type AwilixContainer } from 'awilix'
import { createBrokerNetworkRequestUseCase } from './application/broker-network-request.usecase'
import { createHmacPluginNetworkTokenAdapter } from './adapters/outbound/hmac-plugin-network-token.adapter'
import { createMemoryNonceStoreAdapter } from './adapters/outbound/memory-nonce-store.adapter'
import { createNodeHttpsNetworkTransportAdapter } from './adapters/outbound/node-https-network-transport.adapter'
import { createNodeNetworkResolverAdapter } from './adapters/outbound/node-network-resolver.adapter'
import type { NetworkResolverPort } from './domain/ports/network-resolver.port'
import type { NetworkTransportPort } from './domain/ports/network-transport.port'
import type { NonceStorePort } from './domain/ports/nonce-store.port'
import type { PluginNetworkGrantStatusPort } from './domain/ports/plugin-network-grant-status.port'
import type { PluginNetworkTokenPort } from './domain/ports/plugin-network-token.port'
import type { SecretsProvider } from '../../shared/secrets/secrets.port'

/**
 * Wires the optional hosted plugin-network broker. The composition root must first provide a
 * server-authoritative grant-status port and SecretsProvider; this module never trusts a grant
 * submitted by the browser or reads process.env directly.
 */
export function registerPluginNetworkModule(container: AwilixContainer): void {
  container.register({
    pluginNetworkNonceStore: asFunction(() => createMemoryNonceStoreAdapter()).singleton(),
    pluginNetworkTokenService: asFunction(
      ({
        secretsProvider,
        pluginNetworkNonceStore,
        pluginNetworkGrantStatus,
      }: {
        secretsProvider: SecretsProvider
        pluginNetworkNonceStore: NonceStorePort
        pluginNetworkGrantStatus: PluginNetworkGrantStatusPort
      }) =>
        createHmacPluginNetworkTokenAdapter({
          secret: new Uint8Array(
            Buffer.from(secretsProvider.require('PLUGIN_NETWORK_TOKEN_SECRET'), 'base64url'),
          ),
          nonces: pluginNetworkNonceStore,
          grants: pluginNetworkGrantStatus,
        }),
    ).singleton(),
    pluginNetworkResolver: asFunction(() => createNodeNetworkResolverAdapter()).singleton(),
    pluginNetworkTransport: asFunction(() =>
      createNodeHttpsNetworkTransportAdapter(),
    ).singleton(),
    brokerNetworkRequestUseCase: asFunction(
      ({
        pluginNetworkTokenService,
        pluginNetworkResolver,
        pluginNetworkTransport,
      }: {
        pluginNetworkTokenService: PluginNetworkTokenPort
        pluginNetworkResolver: NetworkResolverPort
        pluginNetworkTransport: NetworkTransportPort
      }) =>
        createBrokerNetworkRequestUseCase({
          tokens: pluginNetworkTokenService,
          resolver: pluginNetworkResolver,
          transport: pluginNetworkTransport,
        }),
    ).scoped(),
  })
}
