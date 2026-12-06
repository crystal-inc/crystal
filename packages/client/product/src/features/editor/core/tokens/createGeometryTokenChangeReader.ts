import { isInComponentDefinitionByLookup } from '@repo/engine/scene';
import type { TokenStoreChange } from '@repo/engine/tokens';
import type { GeometryTokenChangeReader } from '@repo/renderer';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';

/**
 * Only definitions added in one observed revision can be classified here.
 * The Token store computes affectedPaths across Sets and transitive aliases.
 * An active preview can hide a canonical alias, so it cannot certify a frame.
 */
function addedDefinitionPaths(change: TokenStoreChange): readonly string[] | undefined {
  if (
    change.resolutionContextChanged || change.baseFontSizeChanged ||
    change.previewTokenIds.length || change.previewOwners.length ||
    !change.tokenChanges.length || !change.affectedPaths.length ||
    !change.tokenChanges.every((record) => record.kind === 'added')
  ) return undefined;
  return change.affectedPaths;
}

/** The document's binding index includes both physical nodes and instance overrides. */
export function createGeometryTokenChangeReader(
  doc: WorkspaceDoc,
  page: WorkspacePage,
): GeometryTokenChangeReader {
  const store = doc.tokenStore;
  let previousVersion = store.getVersion();
  // One pending notification. A skipped revision is unknown at consumption.
  let pending: TokenStoreChange | undefined;
  const unsubscribe = store.subscribe((change) => { pending = change; });
  return {
    consume(stagedNodes) {
      const before = previousVersion;
      previousVersion = store.getVersion();
      const change = pending;
      pending = undefined;
      if (
        !stagedNodes?.size || !change || change.version !== before + 1 ||
        change.version !== previousVersion || store.getPreviewStore().hasPreviews()
      ) return false;
      const paths = addedDefinitionPaths(change);
      if (
        !paths || doc.hasUnpublishedChanges || doc.getPage(page.id) !== page ||
        doc.getPages().some((candidate) =>
          !candidate.isSceneGraphLoaded || !candidate.sceneGraph.hasCompleteShadowProjection(),
        )
      ) return false;

      // A component source on another page or in the landing may already
      // have visible instances. Prove only ordinary physical landing nodes.
      const graph = page.sceneGraph;
      const componentAncestors = new Map<string, boolean>();
      for (const path of paths) {
        for (const { pageId, sceneTarget } of doc.valueSourceIndex.getConsumersForToken(path)) {
          if (pageId !== page.id || sceneTarget.kind !== 'node') return false;
          const id = sceneTarget.nodeId;
          const node = graph.getNode(id);
          if (
            !stagedNodes.has(id) || !node || node.components.instance || node.components.instanceOverrides ||
            isInComponentDefinitionByLookup(
              id, (key) => graph.getNode(key), (key) => graph.getNode(key)?.parentId, componentAncestors,
            )
          ) return false;
        }
      }
      return true;
    },
    dispose() {
      unsubscribe();
      pending = undefined;
    },
  };
}
