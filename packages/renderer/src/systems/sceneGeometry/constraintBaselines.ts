import { getParentingConfig } from '@repo/engine/nodes';
import { getNodeConstraints, hasAutoLayout } from '@repo/engine/layout';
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
  /** A canonical joint write can anchor position and extent independently. */
  readonly positionParentExtent?: number;
  readonly extentParentExtent?: number;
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
    hasContainerExtentWrite: boolean,
  ): void {
    if (this.axes.size === 0 && !hasContainerExtentWrite) return;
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
          const joint =
            touches.get(axis.parentId)?.has('transform:' + axis.dimension) ===
              true &&
            previous.get(axis.parentId)?.[axis.dimension] !== currentExtent;
          const fieldScoped =
            joint ||
            child.baseline.positionParentExtent !== undefined ||
            child.baseline.extentParentExtent !== undefined;
          if (fieldScoped) {
            const parentExtent = currentExtent;
            child.baseline = {
              ...child.baseline,
              ...(fields?.has('transform:' + position)
                ? {
                    position: node.components.transform[position],
                    positionParentExtent: parentExtent,
                  }
                : {}),
              ...(fields?.has('transform:' + axis.dimension)
                ? {
                    extent: node.components.transform[axis.dimension],
                    extentParentExtent: parentExtent,
                  }
                : {}),
            };
            if (fields?.has('transform:' + position))
              child.predictedPosition = node.components.transform[position];
            if (fields?.has('transform:' + axis.dimension))
              child.predictedExtent = node.components.transform[axis.dimension];
          } else {
            child.baseline = {
              parentExtent: owned ? currentExtent : axis.projectedExtent,
              position: node.components.transform[position],
              extent: node.components.transform[axis.dimension],
            };
            child.predictedPosition = node.components.transform[position];
            child.predictedExtent = node.components.transform[axis.dimension];
          }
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
    if (!hasContainerExtentWrite) return;
    // A joint canonical parent/child write already supplies that child's answer.
    // Remember its per-field parent extent, irrespective of publication authority.
    // Parent-only input still derives every constraint field from its old basis.
    for (const [id, fields] of touches) {
      const node = graph.getNode(id);
      if (!node?.parentId) continue;
      const parent = graph.getNode(node.parentId);
      if (
        !parent ||
        !getParentingConfig(parent).constrainsChildren ||
        (hasAutoLayout(parent) &&
          node.components.layoutChild?.participation !== 'absolute')
      )
        continue;
      const parentFields = touches.get(node.parentId);
      const old = previous.get(node.parentId);
      if (!parentFields || !old) continue;
      const constraints = getNodeConstraints(node);
      for (const dimension of ['width', 'height'] as const) {
        const position = dimension === 'width' ? 'x' : 'y';
        const mode =
          dimension === 'width' ? constraints.horizontal : constraints.vertical;
        const currentExtent = parent.components.transform[dimension];
        if (
          !parentFields.has('transform:' + dimension) ||
          currentExtent === old[dimension]
        )
          continue;
        const positionWritten =
          fields.has('transform:' + position) &&
          (mode === 'max' || mode === 'center' || mode === 'scale');
        const extentWritten =
          fields.has('transform:' + dimension) &&
          (mode === 'stretch' || mode === 'scale');
        if (!positionWritten && !extentWritten) continue;
        const key = node.parentId + '\0' + dimension;
        const axis = this.axes.get(key) ?? {
          parentId: node.parentId,
          dimension,
          projectedExtent: old[dimension],
          children: new Map<string, PendingChild>(),
        };
        const transform = node.components.transform;
        const child = axis.children.get(id) ?? {
          baseline: {
            parentExtent: old[dimension],
            position: transform[position],
            extent: transform[dimension],
          },
          predictedPosition: transform[position],
          predictedExtent: transform[dimension],
        };
        child.baseline = {
          ...child.baseline,
          ...(positionWritten
            ? {
                position: transform[position],
                positionParentExtent: currentExtent,
              }
            : {}),
          ...(extentWritten
            ? {
                extent: transform[dimension],
                extentParentExtent: currentExtent,
              }
            : {}),
        };
        axis.children.set(id, child);
        this.axes.set(key, axis);
      }
    }
  }
  capture(
    graph: SceneGraphLike,
    projected: GeometryReadView,
    privatePatches: ReadonlyMap<string, LocalSceneComponentPatch>,
    previous: ReadonlyMap<string, GeometrySize>,
  ): void {
    if (privatePatches.size === 0) {
      this.axes.clear();
      return;
    }
    for (const [parentId, old] of previous) {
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
