import { captureContract } from './capture/contract'
import { frontierDevContract } from './frontier-dev/contract'
import { aiContract } from './ai/contract'
import { specializedWorkContract } from './specialized-work/contract'

export * from './web-import/layer-tree'
export * from './capture/diagnostics'
export * from './capture/contract'
export * from './frontier-dev/contract'
export * from './frontier-draft/capabilities'
export * from './frontier-draft/projection'
export * from './plugin-network/contract'
export * from './ai/contract'

/**
 * The namespaced registry of every backend feature's contract — the ONE shape the server mounts
 * (namespaced, `main/router.ts`) and the web client is typed off (a single client off the whole
 * contract). Grows by feature, one entry each:
 *
 *   export const apiContract = { capture: captureContract, ai: aiContract, documents: documentsContract }
 */
export const apiContract = {
  ai: aiContract,
  specializedWork: specializedWorkContract,
  capture: captureContract,
  frontierDev: frontierDevContract,
}
