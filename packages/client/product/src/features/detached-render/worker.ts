/**
 * What a host's detached-render worker needs from the product: the one job runner, the font
 * residency a worker resolves its own faces through, and the contract its editor side speaks.
 * Published as `@repo/product/detached-render`.
 */
export { runDetachedRenderJob } from './runDetachedRenderJob';
export { resolveWorkerFonts } from './scene/resolveWorkerFonts';
export type {
  DetachedRenderEditorAccess,
  DetachedRenderJob,
  DetachedRenderResult,
  RenderDetachedOffThread,
} from './detachedRenderJob';
