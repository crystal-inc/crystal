import { asFunction, type AwilixContainer } from 'awilix'
import type { SecretsProvider } from '../../shared/secrets/secrets.port'
import { createProviderSelectingAdapter } from './adapters/outbound/provider-selecting.adapter'
import { createSearchStockPhotosUseCase } from './application/search-stock-photos.usecase'

/**
 * Wire the stock-photos feature's ports -> adapters into the root container (the BFF proxy).
 *
 * - `stockPhotoSearch`: the provider-selecting adapter (Pexels preferred, Unsplash fallback). It
 *   reads its key through the `secretsProvider` seam, so the key never reaches the client and the
 *   secret SOURCE can be swapped (Vault/AWS-SM) without touching the adapter.
 * - `searchStockPhotosUseCase`: the application use-case (closes over `stockPhotoSearch`).
 *
 * Both are SCOPED so they build per request (consistent with capture; the search is a one-shot
 * outbound fetch, so per-request construction is cheap).
 */
export function registerStockPhotosModule(container: AwilixContainer): void {
  container.register({
    stockPhotoSearch: asFunction(({ secretsProvider }: { secretsProvider: SecretsProvider }) =>
      createProviderSelectingAdapter({ secrets: secretsProvider }),
    ).scoped(),
    searchStockPhotosUseCase: asFunction(({ stockPhotoSearch }) =>
      createSearchStockPhotosUseCase({ stockPhotoSearch }),
    ).scoped(),
  })
}
