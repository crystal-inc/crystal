import { captureContract } from './capture/contract'
import { stockPhotosContract } from './stock-photos/contract'

export * from './web-import/layer-tree'
export * from './capture/diagnostics'
export * from './capture/contract'
export * from './stock-photos/contract'

/**
 * The namespaced registry of every backend feature's contract — the ONE shape the server mounts
 * (namespaced, `main/router.ts`) and the web client is typed off (a single client off the whole
 * contract). Grows by feature, one entry each:
 *
 *   export const apiContract = { capture: captureContract, ai: aiContract, documents: documentsContract }
 */
export const apiContract = { capture: captureContract, stockPhotos: stockPhotosContract }
