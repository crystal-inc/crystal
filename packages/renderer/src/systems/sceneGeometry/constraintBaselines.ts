import { getParentingConfig } from '@repo/engine/nodes';
import { hasAutoLayout } from '@repo/engine/layout';
import type {
  SceneGraphLike,
  SceneGraphWriteFact,
  LocalSceneComponentPatch,
} from '@repo/engine/scene';
import type { GeometryReadView, GeometrySize } from './types';

export interface ConstraintAxisBaseline {
  readonly parentExtent: number;
  readonly position: number;
  readonly extent: number;
}
export type ConstraintBaselines = ReadonlyMap<
  string,
  {
    readonly width?: ConstraintAxisBaseline;
    readonly height?: ConstraintAxisBaseline;
  }
>;
interface PendingChild {
  baseline: ConstraintAxisBaseline;
  predictedPosition: number;
  predictedExtent: number;
}
interface PendingAxis {
  readonly parentId: string;
  readonly dimension: 'width' | 'height';
  projectedExtent: number;
  readonly children: Map<string, PendingChild>;
}

/** Numeric work-in-progress for private constraint axes. One branch per live
 * parent/axis; no transaction identities or histories. Incoming ambiguous child
 * axes rebase to canonical authority, never replaying the old parent delta. */
export class PendingConstraintBaselines {
  private readonly axes = new Map<string, PendingAxis>();
  clear(): void {
    this.axes.clear();
  }
  read(): ConstraintBaselines {
    const result = new Map<
      string,
      { width?: ConstraintAxisBaseline; height?: ConstraintAxisBaseline }
    >();
    for (const axis of this.axes.values())
      for (const [id, child] of axis.children) {
        const entry = result.get(id) ?? {};
        entry[axis.dimension] = child.baseline;
        result.set(id, entry);
      }
    return result;
  }
  receive(
    graph: SceneGraphLike,
    facts: readonly SceneGraphWriteFact[],
    owned: boolean,
    previous: Map<string, GeometrySize>,
  ): void {
    const touches = new Map<string, Set<string>>();
    for (const fact of facts) {
      if (fact.kind !== 'map' || fact.path.length > 0) continue;
      const keys = touches.get(fact.nodeId) ?? new Set<string>();
      for (const { key } of fact.keys) keys.add(key);
      touches.set(fact.nodeId, keys);
    }
    for (const [key, axis] of this.axes) {
      const parent = graph.getNode(axis.parentId);
      if (!parent) {
        this.axes.delete(key);
        continue;
      }
      const position = axis.dimension === 'width' ? 'x' : 'y';
      const currentExtent = parent.components.transform[axis.dimension];
      for (const [id, child] of axis.children) {
        const node = graph.getNode(id);
        if (!node || node.parentId !== axis.parentId) {
          axis.children.delete(id);
          continue;
        }
        const fields = touches.get(id);
        if (
          fields?.has(`transform:${position}`) ||
          fields?.has(`transform:${axis.dimension}`)
        ) {
          child.baseline = {
            parentExtent: owned ? currentExtent : axis.projectedExtent,
            position: node.components.transform[position],
            extent: node.components.transform[axis.dimension],
          };
          child.predictedPosition = node.components.transform[position];
          child.predictedExtent = node.components.transform[axis.dimension];
        }
      }
      // Numerical consistency acknowledges an axis, not authorship or a repair
      // discriminator. An exact local revision always supersedes first.
      if (
        !owned &&
        currentExtent === axis.projectedExtent &&
        [...axis.children].every(([id, child]) => {
          const transform = graph.getNode(id)!.components.transform;
          return (
            transform[position] === child.predictedPosition &&
            transform[axis.dimension] === child.predictedExtent
          );
        })
      ) {
        const old = previous.get(axis.parentId) ?? parent.components.transform;
        previous.set(axis.parentId, {
          ...old,
          [axis.dimension]: currentExtent,
        });
        this.axes.delete(key);
      }
    }
  }
  capture(
    graph: SceneGraphLike,
    projected: GeometryReadView,
    privatePatches: ReadonlyMap<string, LocalSceneComponentPatch>,
    previous: ReadonlyMap<string, GeometrySize>,
    /**
     * The only containers whose axes can have changed: every other container
     * keeps its size, its children and their private patches, so recapturing
     * an axis that is already open would write the values it holds. Omitted
     * on a whole-scene frame, which visits every container.
     */
    candidates?: ReadonlySet<string>,
  ): void {
    if (privatePatches.size === 0) {
      this.axes.clear();
      return;
    }
    const parents = candidates ?? previous.keys();
    for (const parentId of parents) {
      const old = previous.get(parentId);
      if (!old) continue;
      const parent = projected.getNode(parentId);
      if (!parent || !getParentingConfig(parent).constrainsChildren) continue;
      for (const dimension of ['width', 'height'] as const) {
        const position = dimension === 'width' ? 'x' : 'y';
        const extent = parent.components.transform[dimension];
        const key = `${parentId}\0${dimension}`;
        const existing = this.axes.get(key);
        const children = graph.getChildIds(parentId).filter((id) => {
          const child = graph.getNode(id);
          return (
            child &&
            (!hasAutoLayout(parent) ||
              child.components.layoutChild?.participation === 'absolute')
          );
        });
        const pending =
          privatePatches.get(parentId)?.transform?.[dimension] !== undefined ||
          children.some((id) => {
            const patch = privatePatches.get(id)?.transform;
            return (
              patch?.[position] !== undefined ||
              patch?.[dimension] !== undefined
            );
          });
        if (!pending) {
          this.axes.delete(key);
          continue;
        }
        if (extent === old[dimension] && !existing) continue;
        const axis = existing ?? {
          parentId,
          dimension,
          projectedExtent: extent,
          children: new Map<string, PendingChild>(),
        };
        axis.projectedExtent = extent;
        for (const id of children) {
          const canonical = graph.getNode(id)!.components.transform;
          const solved = projected.getNode(id)!.components.transform;
          const child = axis.children.get(id) ?? {
            baseline: {
              parentExtent: old[dimension],
              position: canonical[position],
              extent: canonical[dimension],
            },
            predictedPosition: solved[position],
            predictedExtent: solved[dimension],
          };
          child.predictedPosition = solved[position];
          child.predictedExtent = solved[dimension];
          axis.children.set(id, child);
        }
        this.axes.set(key, axis);
      }
    }
  }
}
