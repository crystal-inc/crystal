import {
  decodeNativeSceneSnapshot,
  parseNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { hashCanonicalJsonValue } from '@repo/shared';
import * as Y from 'yjs';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import type { PreparedCandidateImmutableResourceContext } from './candidateApplyTypes';
import { atomicWithPreparedCandidateResources } from '../../atomic/atomicWithPreparedCandidateResources';

export interface LiveDesignCheckpointInputV1 {
  readonly runId: string;
  readonly branchId: string;
  readonly logicalPageId: string;
  readonly parentId: string | null;
  readonly previousSourceIds: readonly string[];
  readonly previousRootIds: readonly string[];
  /** Source roots of the predecessor, when an authorized execution renamed them. */
  readonly previousRootSourceIds?: readonly string[];
  readonly placement: Readonly<{ x: number; y: number }> | null;
  readonly protectedEntityIds: readonly string[];
  readonly context: PreparedCandidateImmutableResourceContext;
}

/** Stable across checkpoints; deliberately excludes candidate/checkpoint hashes. */
export function liveDesignNodeId(
  runId: string,
  branchId: string,
  sourceId: string,
): string {
  return `ai-live:${hashCanonicalJsonValue({ domain: 'live-design-node-v1', runId, branchId, sourceId }).slice(7)}`;
}

/** Private server projection on a detached document. The caller owns canonical CAS/authorization. */
export async function applyLiveDesignCheckpoint(
  workspace: WorkspaceDoc,
  input: LiveDesignCheckpointInputV1,
) {
  const page = workspace.getPage(input.logicalPageId);
  if (!page) throw new Error('LIVE_PAGE_MISSING');
  const snapshot = parseNativeSceneSnapshot(input.context.snapshot);
  const source = decodeNativeSceneSnapshot(snapshot);
  try {
    const graph = page.sceneGraph;
    const namespaceId = (sourceId: string) =>
      liveDesignNodeId(input.runId, input.branchId, sourceId);
    const roots = source.getRootIds();
    if (roots.length === 0) throw new Error('LIVE_EMPTY_CHECKPOINT');
    if (
      input.previousRootIds.length &&
      roots.length !== input.previousRootIds.length
    )
      throw new Error('LIVE_ROOT_IDENTITY_CHANGED');
    // Root ownership and placement survive authorized branch succession. Child
    // namespaces remain stable; renamed source roots map to the already owned roots.
    const rootIds = input.previousRootIds.length
      ? [...input.previousRootIds]
      : roots.map(namespaceId);
    const rootMap = new Map(
      roots.map((root, index) => [root, rootIds[index]!]),
    );
    const id = (sourceId: string) =>
      rootMap.get(sourceId) ?? namespaceId(sourceId);
    const previousRoots =
      input.previousRootSourceIds ??
      input.previousSourceIds.filter((sourceId) =>
        input.previousRootIds.includes(namespaceId(sourceId)),
      );
    if (previousRoots.length !== input.previousRootIds.length)
      throw new Error('LIVE_ROOT_OWNERSHIP_MISSING');
    const previousRootMap = new Map(
      previousRoots.map((root, index) => [root, input.previousRootIds[index]!]),
    );
    const previous = new Set(
      input.previousSourceIds.map(
        (sourceId) => previousRootMap.get(sourceId) ?? namespaceId(sourceId),
      ),
    );
    const projectedIds = [...source.getAllNodes().keys()].map(id);
    if (new Set(projectedIds).size !== projectedIds.length)
      throw new Error('LIVE_NODE_ID_COLLISION');
    if (
      input.parentId !== null &&
      (!graph.getNode(input.parentId) ||
        input.protectedEntityIds.includes(input.parentId))
    )
      throw new Error('LIVE_DESTINATION_REJECTED');
    if (
      !previous.size &&
      input.parentId !== null &&
      graph.getChildIds(input.parentId).length
    )
      throw new Error('LIVE_DESTINATION_OCCUPIED');
    for (const sourceId of source.getAllNodes().keys()) {
      if (graph.getNode(id(sourceId)) && !previous.has(id(sourceId)))
        throw new Error('LIVE_NODE_ID_COLLISION');
    }
    for (const existing of previous) {
      if (
        !graph.getNode(existing) ||
        input.protectedEntityIds.includes(existing)
      )
        throw new Error('LIVE_OWNED_NODE_CHANGED');
      for (const child of graph.getChildIds(existing))
        if (!previous.has(child)) throw new Error('LIVE_FOREIGN_CHILD');
    }
    // Existing page content is never moved. Placement is fixed at the first checkpoint.
    const placement =
      input.placement ??
      (input.parentId !== null
        ? { x: 0, y: 0 }
        : {
            x: graph.getRootIds().reduce((right, root) => {
              const transform = graph.getNode(root)?.components.transform;
              return Math.max(
                right,
                transform ? transform.x + transform.width + 80 : right,
              );
            }, 0),
            y: 0,
          });
    const before = Y.encodeStateVector(workspace.ydoc);
    await atomicWithPreparedCandidateResources(
      workspace,
      'Apply live design checkpoint',
      workspace.getRevision(),
      input.context.resources,
      () => {
        // Only the namespace owned by this run is replaced. Strict document CAS prevents
        // concurrent edits from being overwritten; stable IDs preserve hierarchy identity.
        for (const root of input.previousRootIds) graph.removeNode(root);
        const append = (sourceId: string) => {
          const node = source.getNode(sourceId)!;
          if (
            ![
              'frame',
              'group',
              'rect',
              'ellipse',
              'text',
              'line',
              'polygon',
              'star',
              'path',
            ].includes(node.type)
          )
            throw new Error('LIVE_NODE_TYPE_UNSUPPORTED');
          const root = node.parentId === null;
          graph.addNode(
            {
              ...node,
              id: id(sourceId),
              parentId: root ? input.parentId : id(node.parentId!),
              components: {
                ...node.components,
                transform: root
                  ? {
                      ...node.components.transform,
                      x: node.components.transform.x + placement.x,
                      y: node.components.transform.y + placement.y,
                    }
                  : node.components.transform,
              },
            },
            root ? input.parentId : id(node.parentId!),
          );
          for (const child of source.getChildIds(sourceId)) append(child);
        };
        for (const root of roots) append(root);
      },
    );
    return {
      encodedWorkspaceTransaction: Y.encodeStateAsUpdate(
        workspace.ydoc,
        before,
      ),
      rootIds,
      sourceIds: [...source.getAllNodes().keys()],
      placement,
    };
  } finally {
    source.destroy();
  }
}
