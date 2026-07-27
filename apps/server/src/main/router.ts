import { buildCaptureRouter } from '../features/capture/adapters/inbound/capture.http'
import { buildFrontierRunRouter } from '../features/frontier-run/adapters/inbound/frontier-run.http'

/**
 * Assemble the root oRPC router from the feature routers, NAMESPACED by feature
 * (`{ capture: … }`). oRPC derives the wire path from the router key path, so this nesting makes
 * the paths mirror `@repo/api-contracts`'s shape — `POST /rpc/capture/renderWebLayers` — which lets
 * the web app talk to the whole backend through ONE typed client off the full `apiContract`
 * (`client.capture.renderWebLayers`, future `client.ai.*`, …) instead of a client per sub-contract.
 *
 * Adding a feature is one key here (mirrors `compose.ts` for DI): `{ capture: …, ai: buildAiRouter() }`.
 */
export function buildRpcRouter() {
  return {
    capture: buildCaptureRouter(),
    frontierRun: buildFrontierRunRouter(),
  }
}
