import type { EditTargetContext } from '@repo/engine/nodes';
import {
  nodeSceneTarget,
  resolveSceneTarget,
  type ComponentIndexReader,
  type ResolvedSceneTarget,
  type SceneGraphLike,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';

export { nodeSceneTarget } from '@repo/engine/scene';

export function nodeSceneTargets(nodeIds: Iterable<string>): SceneTarget[] {
  return [...nodeIds].map(nodeSceneTarget);
}

/** Renderer-facing read model; Product owns mutation and ordering semantics. */
export interface RendererSceneSelection {
  readonly targets: ReadonlyMap<SceneTargetKey, SceneTarget>;
  readonly primaryKey: SceneTargetKey | null;
  readonly hoveredTarget: SceneTarget | null;
  readonly dropTargetFrameId: string | null;
}

/** Local projection for legacy algorithms that operate on materialized nodes. */
export function selectedNodeIds(
  selection: RendererSceneSelection,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const target of selection.targets.values()) {
    if (target.kind === 'node') ids.add(target.nodeId);
  }
  return ids;
}

/** The exact selected target when and only when selection has one member. */
export function singleSelectedTarget(
  selection: RendererSceneSelection,
): SceneTarget | null {
  if (selection.targets.size !== 1) return null;
  return selection.targets.values().next().value ?? null;
}

export function selectionHasInstanceLayers(
  selection: RendererSceneSelection,
): boolean {
  for (const target of selection.targets.values()) {
    if (target.kind === 'instance-layer') return true;
  }
  return false;
}

/** Resolve the exact selected targets once for target-aware renderer consumers. */
export function resolveSelectedTargets(
  selection: RendererSceneSelection,
  input: {
    readonly pageId: string;
    readonly graph: SceneGraphLike;
    readonly components: ComponentIndexReader;
  },
): ResolvedSceneTarget[] {
  const resolved: ResolvedSceneTarget[] = [];
  for (const target of selection.targets.values()) {
    const value = resolveSceneTarget({ ...input, target });
    if (value) resolved.push(value);
  }
  return resolved;
}

/** Domain-policy contexts projected from an already resolved selection. */
export function resolvedTargetContexts(
  targets: readonly ResolvedSceneTarget[],
): EditTargetContext[] {
  return targets.map(({ target, node }) => ({ target, node }));
}

/** Local projection for hover chrome that currently draws concrete nodes. */
export function hoveredNodeId(
  selection: RendererSceneSelection,
): string | null {
  return selection.hoveredTarget?.kind === 'node'
    ? selection.hoveredTarget.nodeId
    : null;
}
