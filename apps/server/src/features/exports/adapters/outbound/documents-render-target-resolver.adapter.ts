import type { DocumentId, NodeId, RenderTarget } from '../../domain/export.types'
import type { RenderTargetResolverPort } from '../../domain/ports/render-target-resolver.port'

/**
 * The default `RenderTargetResolverPort`. The real impl resolves target node ids against the
 * authoritative document by calling a DI-injected documents port (a read seam owned by the documents
 * feature) — never a cross-feature source import. This adapter is the only place the exports and
 * documents features meet, satisfying the "no feature imports another feature's internals" rule.
 *
 * The injected documents dependency is deliberately left untyped in the skeleton (no cross-feature
 * import) — it is added when documents exposes its read port.
 *
 * SKELETON: throws `not implemented`.
 */
export function createDocumentsRenderTargetResolverAdapter(): RenderTargetResolverPort {
  return {
    resolve(_documentId: DocumentId, _nodeIds: readonly NodeId[]): Promise<readonly RenderTarget[]> {
      throw new Error('renderTargetResolver.resolve: not implemented')
    },
  }
}
