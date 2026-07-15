import { lookup } from 'node:dns/promises'
import type { NetworkResolverPort } from '../../domain/ports/network-resolver.port'

export function createNodeNetworkResolverAdapter(): NetworkResolverPort {
  return Object.freeze({
    async resolve(hostname: string): Promise<readonly string[]> {
      const answers = await lookup(hostname, { all: true, order: 'verbatim' })
      return Object.freeze(answers.map(({ address }) => address))
    },
  })
}
