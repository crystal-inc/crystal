import {
  resolveSceneTarget,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  type TokenPreviewOwner,
  type TokenPreviewSelection,
  type TokenResolutionSnapshot,
  type PropertySourceTokenSnapshot,
  type TokenValue,
} from '@repo/engine/tokens';
import type { ValueSourceWorkspace } from '../../design-document/WorkspaceSceneView';

export interface NodeAwareResolutionOptions {
  readonly excludePreviewOwner?: TokenPreviewOwner;
  readonly previewSelection?: TokenPreviewSelection;
}

/** One node-aware Token Theme snapshot shared by initial apply and propagation. */
export function getNodeAwareResolutionSnapshot(
  doc: ValueSourceWorkspace,
  pageId: string,
  sceneTarget: SceneTarget,
  options: NodeAwareResolutionOptions = {},
): TokenResolutionSnapshot {
  const graph = doc.getPage(pageId)?.sceneGraph;
  const overrides = graph
    ? collectSceneTargetTokenThemeOverrides(doc, pageId, graph, sceneTarget)
    : null;
  return doc.tokenStore.getResolutionSnapshot({
    ...options,
    ...(overrides ? { themeOverrides: overrides } : {}),
  });
}

/** Reuse each effective theme's Token context during one synchronous read of a workspace. */
export function createNodeAwareResolutionReader(
  doc: ValueSourceWorkspace,
  previewSelection: TokenPreviewSelection,
) {
  const snapshots = new Map<string, TokenResolutionSnapshot>();
  // A layer that picks no theme itself reads in its parent's context, so its
  // siblings of that kind share one walk up the page.
  const inherited = new Map<string, TokenResolutionSnapshot>();
  return (pageId: string, graph: SceneGraphLike, sceneTarget: SceneTarget) => {
    const node =
      sceneTarget.kind === 'node'
        ? graph.getNode(sceneTarget.nodeId)
        : undefined;
    const inheritedKey =
      node && !node.components.themeOverrides && !node.components.instance
        ? `${pageId}\u0000${node.parentId ?? ''}`
        : null;
    const known =
      inheritedKey === null ? undefined : inherited.get(inheritedKey);
    if (known) return known;
    const overrides = collectSceneTargetTokenThemeOverrides(
      doc,
      pageId,
      graph,
      sceneTarget,
    );
    const modeKey = JSON.stringify(
      Object.entries(overrides ?? {}).sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      ),
    );
    let snapshot = snapshots.get(modeKey);
    if (!snapshot) {
      snapshot = doc.tokenStore.getResolutionSnapshot({
        previewSelection,
        ...(overrides ? { themeOverrides: overrides } : {}),
      });
      snapshots.set(modeKey, snapshot);
    }
    if (inheritedKey !== null) inherited.set(inheritedKey, snapshot);
    return snapshot;
  };
}

/**
 * Follow the same logical parent chain the scene resolver exposes. For an
 * instance descendant this walks component-layer ancestors first, then the
 * instance root and its physical ancestors. A plain graph.parentId walk starts
 * at the instance root and silently skips the component half of that chain.
 */
export function collectSceneTargetTokenThemeOverrides(
  doc: ValueSourceWorkspace,
  pageId: string,
  graph: SceneGraphLike,
  sceneTarget: SceneTarget,
): Readonly<Record<string, string>> | null {
  let merged: Record<string, string> | null = null;
  let current: SceneTarget | null = sceneTarget;
  const physical = new Set<string>();
  const visited = new Set<string>();

  const collect = (node: ReturnType<SceneGraphLike['getNode']>): void => {
    const overrides = node?.components.themeOverrides?.overrides;
    if (!overrides) return;
    merged ??= {};
    for (const [groupId, themeId] of Object.entries(overrides)) {
      if (!(groupId in merged)) merged[groupId] = themeId;
    }
  };

  while (current) {
    if (current.kind === 'node') {
      const node = graph.getNode(current.nodeId);
      if (!node || physical.has(node.id)) break;
      if (!node.components.instance) {
        physical.add(node.id);
        collect(node);
        current =
          node.parentId === null
            ? null
            : { kind: 'node', nodeId: node.parentId };
        continue;
      }
    }
    const key = JSON.stringify(current);
    if (visited.has(key)) break;
    visited.add(key);
    const resolved = resolveSceneTarget({
      pageId,
      graph,
      components: doc.componentIndex,
      target: current,
    });
    if (!resolved) break;

    // An instance root has two meaningful layers at the same target: explicit
    // overrides on the physical instance win, then the effective variant root
    // supplies groups the instance did not override.
    if (current.kind === 'node' && resolved.rootInstance) {
      collect(resolved.sourceNode);
      if (resolved.node !== resolved.sourceNode) collect(resolved.node);
    } else {
      collect(resolved.node);
    }
    current = resolved.parentTarget;
  }

  return merged;
}

/**
 * The Property-source view of one resolution snapshot, derived once per snapshot.
 *
 * Owner: the snapshot object itself (weak key, released with it). Validity:
 * `TokenResolutionSnapshot` is frozen and `ResolutionCache` hands every caller
 * with the same store version and modes the SAME object, so a derived view can
 * never go stale. Capacity: bounded by the live snapshots.
 *
 * Deriving per call copied the whole Token context once per consumer: an undo's
 * diagnostics reconcile and every propagation walk were O(consumers × Tokens),
 * ~4 s per Cmd+Z on a 12.5k-node file with a few hundred bound properties.
 */
const propertySourceSnapshots = new WeakMap<
  TokenResolutionSnapshot,
  PropertySourceTokenSnapshot
>();

export function toPropertySourceTokenSnapshot(
  snapshot: TokenResolutionSnapshot,
): PropertySourceTokenSnapshot {
  const cached = propertySourceSnapshots.get(snapshot);
  if (cached) return cached;
  const derived: PropertySourceTokenSnapshot = {
    values: new Map(
      [...snapshot.flatContext].map(([path, token]) => [
        path,
        token.value as TokenValue,
      ]),
    ),
    enabledPaths: snapshot.enabledPaths,
  };
  propertySourceSnapshots.set(snapshot, derived);
  return derived;
}

/** Nearest node wins independently for every Token Theme Group. */
export function collectNearestTokenThemeOverrides(
  graph: SceneGraphLike,
  nodeId: string,
): Readonly<Record<string, string>> | null {
  return collectNearestTokenThemeOverridesFromNodeLookup(
    (candidateId) => graph.getNode(candidateId),
    nodeId,
  );
}

export function collectNearestTokenThemeOverridesFromNodeLookup(
  getNode: (nodeId: string) => ReturnType<SceneGraphLike['getNode']>,
  nodeId: string,
): Readonly<Record<string, string>> | null {
  let merged: Record<string, string> | null = null;
  let currentId: string | null = nodeId;
  while (currentId) {
    const node = getNode(currentId);
    if (!node) break;
    const overrides = node.components.themeOverrides?.overrides;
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
