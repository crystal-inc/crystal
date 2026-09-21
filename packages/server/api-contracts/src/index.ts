import { captureContract } from './capture/contract'
import { frontierDevContract } from './frontier-dev/contract'
import { aiContract } from './ai/contract'
import { specializedWorkContract } from './specialized-work/contract'
import { frontierRunContractV2 } from './frontier-run/v2/contract'
import { canvasAutocompleteContract } from './canvas-autocomplete/contract'
import { profileContract } from './profile/contract'

export * from './web-import/layer-tree'
export * from './capture/diagnostics'
export * from './capture/contract'
export * from './frontier-dev/contract'
export * from './frontier-draft/capabilities'
export * from './frontier-draft/projection'
export * from './frontier-run/v2'
export * from './plugin-network/contract'
export * from './ai/contract'
export * from './canvas-autocomplete/contract'
export * from './profile/contract'

/**
 * The namespaced registry of every backend feature's contract — the ONE shape the server mounts
 * (namespaced, `main/router.ts`) and the web client is typed off (a single client off the whole
 * contract). Grows by feature, one entry each:
 *
 *   export const apiContract = { capture: captureContract, ai: aiContract, documents: documentsContract }
 *
 * `frontierRun` is the frozen authenticated v2 design-run contract; the legacy draft/accept/commit
 * surface is deliberately not published here.
 */
type ApiContract = {
  ai: typeof aiContract
  specializedWork: typeof specializedWorkContract
  capture: typeof captureContract
  frontierDev: typeof frontierDevContract
  frontierRun: typeof frontierRunContractV2
  canvasAutocomplete: typeof canvasAutocompleteContract
  profile: typeof profileContract
}

export const apiContract: ApiContract = {
  ai: aiContract,
  specializedWork: specializedWorkContract,
  capture: captureContract,
  frontierDev: frontierDevContract,
  frontierRun: frontierRunContractV2,
  canvasAutocomplete: canvasAutocompleteContract,
  profile: profileContract,
}
