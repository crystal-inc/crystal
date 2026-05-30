import type { DocumentId, NodeId, RenderTarget } from '../export.types'

/**
 * Resolves the abstract export target node ids against the authoritative document into concrete
 * {@link RenderTarget}s the renderer can consume (confirming each node exists + classifying it as a
 * slice or page). The concrete adapter reaches the documents feature ONLY through a DI-injected
 * documents port — never a cross-feature source import — so this seam is the single place the two
 * features meet.
 *
 * SKELETON: interface only.
 */
export interface RenderTargetResolverPort {
  /**
   * Resolve target node ids to render targets. Maps a node id that doesn't exist in the document to a
   * `RenderTargetNotFoundError` in the use-case (this port surfaces the absence, not the error type).
   */
  resolve(documentId: DocumentId, nodeIds: readonly NodeId[]): Promise<readonly RenderTarget[]>
}
