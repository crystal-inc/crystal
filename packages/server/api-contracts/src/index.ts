import { captureContract } from './capture/contract'
import { stockPhotosContract } from './stock-photos/contract'

export * from './web-import/layer-tree'
export * from './capture/diagnostics'
export * from './capture/contract'
export * from './stock-photos/contract'

export const apiContract = { capture: captureContract, stockPhotos: stockPhotosContract }
