import type { SceneGraphLike, SceneTarget } from '@repo/engine/scene';
import type {
  VariablePreviewOwner,
  VariableResolutionSnapshot,
} from '@repo/engine/variables';
import type { PropertySourceTokenSnapshot, TokenValue } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';

export interface NodeAwareResolutionOptions {
  readonly excludePreviewOwner?: VariablePreviewOwner;
}

/** One node-aware Theme snapshot shared by initial apply and propagation. */
export function getNodeAwareResolutionSnapshot(
  doc: WorkspaceDoc,
  pageId: string,
  sceneTarget: SceneTarget,
  options: NodeAwareResolutionOptions = {},
): VariableResolutionSnapshot {
  const graph = doc.getPage(pageId)?.sceneGraph;
  const ownerId =
    sceneTarget.kind === 'node' ? sceneTarget.nodeId : sceneTarget.instanceId;
  const overrides = graph ? collectNearestThemeOverrides(graph, ownerId) : null;
  return doc.variableStore.getResolutionSnapshot({
    ...options,
    ...(overrides ? { modeOverrides: overrides } : {}),
  });
}

export function toPropertySourceTokenSnapshot(
  snapshot: VariableResolutionSnapshot,
): PropertySourceTokenSnapshot {
  return {
    values: new Map(
      [...snapshot.flatContext].map(([path, variable]) => [
        path,
        variable.value as TokenValue,
      ]),
    ),
    enabledPaths: snapshot.enabledPaths,
  };
}

/** Nearest node wins independently for every Theme Group. */
export function collectNearestThemeOverrides(
  graph: SceneGraphLike,
  nodeId: string,
): Readonly<Record<string, string>> | null {
  return collectNearestThemeOverridesFromNodeLookup(
    (candidateId) => graph.getNode(candidateId),
    nodeId,
  );
}

export function collectNearestThemeOverridesFromNodeLookup(
  getNode: (nodeId: string) => ReturnType<SceneGraphLike['getNode']>,
  nodeId: string,
): Readonly<Record<string, string>> | null {
  let merged: Record<string, string> | null = null;
  let currentId: string | null = nodeId;
  while (currentId) {
    const node = getNode(currentId);
    if (!node) break;
    const overrides = node.components.variableModeOverrides?.overrides;
    if (overrides) {
      merged ??= {};
      for (const [groupId, themeId] of Object.entries(overrides)) {
        if (!(groupId in merged)) merged[groupId] = themeId;
      }
    }
    currentId = node.parentId;
  }
  return merged;
}
