import { getParentingConfig, type BaseNode } from '@repo/engine/nodes';
import {
  collectConstraintParticipants,
  hasAutoLayout,
  passesConstraintsThrough,
} from '@repo/engine/layout';
import type {
  SceneChangeFact,
  SceneGraphLike,
  LocalSceneComponentPatch,
} from '@repo/engine/scene';
import type { GeometryReadView, GeometrySize } from './types';
import { replacedComponentFields, transformFieldLabel } from './causalGeometry';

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

/**
 * Where `id` sits as a participant of `frameId`'s constraint reflow: its box in
 * the frame's space, through the groups passing constraints through between
 * them (outermost first). `null` when it is not reached that way. Baselines
 * are kept in the frame's space, as the constraints stage resolves them.
 */
function participantBox(
  read: { getNode(id: string): BaseNode | undefined },
  id: string,
  frameId: string,
): {
  readonly box: { x: number; y: number; width: number; height: number };
  readonly via: readonly string[];
} | null {
  const node = read.getNode(id);
  if (!node) return null;
  const { x, y, width, height } = node.components.transform;
  const box = { x, y, width, height };
  const via: string[] = [];
  for (let parentId = node.parentId; parentId !== frameId;) {
    const group = parentId ? read.getNode(parentId) : undefined;
    if (!group || !passesConstraintsThrough(group)) return null;
    box.x += group.components.transform.x;
    box.y += group.components.transform.y;
    via.unshift(group.id);
    parentId = group.parentId;
  }
  return { box, via };
}

/** A constraining container reflows its absolute children only under auto layout. */
const reflowedBy =
  (frame: BaseNode) =>
  (child: BaseNode): boolean =>
    !hasAutoLayout(frame) ||
    child.components.layoutChild?.participation === 'absolute';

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
    facts: readonly SceneChangeFact[],
    owned: boolean,
    /** The remembered container sizes; a rebase writes through `set`. */
    previous: {
      get(id: string): GeometrySize | undefined;
      set(id: string, size: GeometrySize): void;
    },
  ): void {
    const touches = replacedComponentFields(facts);
    for (const [key, axis] of this.axes) {
      const parent = graph.getNode(axis.parentId);
      if (!parent) {
        this.axes.delete(key);
        continue;
      }
      const position = axis.dimension === 'width' ? 'x' : 'y';
      const currentExtent = parent.components.transform[axis.dimension];
      for (const [id, child] of axis.children) {
        const at = participantBox(graph, id, axis.parentId);
        if (!at) {
          axis.children.delete(id);
          continue;
        }
        // A group it sits in moving moves it in the frame's space too.
        const fields = touches.get(id);
        const positionTouched =
          fields?.has(transformFieldLabel(position)) === true ||
          at.via.some((groupId) =>
            touches.get(groupId)?.has(transformFieldLabel(position)),
          );
        const extentTouched =
          fields?.has(transformFieldLabel(axis.dimension)) === true;
        if (positionTouched || extentTouched) {
          const joint =
            touches
              .get(axis.parentId)
              ?.has(transformFieldLabel(axis.dimension)) === true &&
            previous.get(axis.parentId)?.[axis.dimension] !== currentExtent;
          const fieldScoped =
            joint ||
            child.baseline.positionParentExtent !== undefined ||
            child.baseline.extentParentExtent !== undefined;
          if (fieldScoped) {
            const parentExtent = currentExtent;
            child.baseline = {
              ...child.baseline,
              ...(positionTouched
                ? {
                    position: at.box[position],
                    positionParentExtent: parentExtent,
                  }
                : {}),
              ...(extentTouched
                ? {
                    extent: at.box[axis.dimension],
                    extentParentExtent: parentExtent,
                  }
                : {}),
            };
            if (positionTouched) child.predictedPosition = at.box[position];
            if (extentTouched) child.predictedExtent = at.box[axis.dimension];
          } else {
            child.baseline = {
              parentExtent: owned ? currentExtent : axis.projectedExtent,
              position: at.box[position],
              extent: at.box[axis.dimension],
            };
            child.predictedPosition = at.box[position];
            child.predictedExtent = at.box[axis.dimension];
          }
        }
      }
      // Numerical consistency acknowledges an axis, not authorship or a repair
      // discriminator. An exact local revision always supersedes first.
      if (
        !owned &&
        currentExtent === axis.projectedExtent &&
        [...axis.children].every(([id, child]) => {
          const box = participantBox(graph, id, axis.parentId)!.box;
          return (
            box[position] === child.predictedPosition &&
            box[axis.dimension] === child.predictedExtent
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
    // A joint canonical parent/child write already supplies that child's answer.
    // Remember its per-field parent extent, irrespective of publication authority.
    // Parent-only input still derives every constraint field from its old basis.
    // The children are the frame's reflow participants: a layer inside groups
    // passing constraints through is answered by the same write, in the frame's
    // space, whether the writer moved it or the group around it.
    for (const [frameId, frameFields] of touches) {
      const frame = graph.getNode(frameId);
      const old = previous.get(frameId);
      if (
        !frame ||
        !old ||
        !getParentingConfig(frame).acceptsChildren ||
        !getParentingConfig(frame).constrainsChildren
      )
        continue;
      const resized = (['width', 'height'] as const).filter(
        (dimension) =>
          frameFields.has(transformFieldLabel(dimension)) &&
          frame.components.transform[dimension] !== old[dimension],
      );
      if (resized.length === 0) continue;
      for (const participant of collectConstraintParticipants(
        graph,
        frameId,
        reflowedBy(frame),
      )) {
        const fields = touches.get(participant.id);
        for (const dimension of resized) {
          const position = dimension === 'width' ? 'x' : 'y';
          const mode =
            dimension === 'width'
              ? participant.constraints.horizontal
              : participant.constraints.vertical;
          const currentExtent = frame.components.transform[dimension];
          const positionWritten =
            (fields?.has(transformFieldLabel(position)) === true ||
              participant.via.some((groupId) =>
                touches.get(groupId)?.has(transformFieldLabel(position)),
              )) &&
            (mode === 'max' || mode === 'center' || mode === 'scale');
          const extentWritten =
            fields?.has(transformFieldLabel(dimension)) === true &&
            (mode === 'stretch' || mode === 'scale');
          if (!positionWritten && !extentWritten) continue;
          const key = frameId + '\0' + dimension;
          const axis = this.axes.get(key) ?? {
            parentId: frameId,
            dimension,
            projectedExtent: old[dimension],
            children: new Map<string, PendingChild>(),
          };
          const box = participant.transform;
          const child = axis.children.get(participant.id) ?? {
            baseline: {
              parentExtent: old[dimension],
              position: box[position],
              extent: box[dimension],
            },
            predictedPosition: box[position],
            predictedExtent: box[dimension],
          };
          child.baseline = {
            ...child.baseline,
            ...(positionWritten
              ? {
                  position: box[position],
                  positionParentExtent: currentExtent,
                }
              : {}),
            ...(extentWritten
              ? {
                  extent: box[dimension],
                  extentParentExtent: currentExtent,
                }
              : {}),
          };
          axis.children.set(participant.id, child);
          this.axes.set(key, axis);
        }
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
        const children = collectConstraintParticipants(
          graph,
          parentId,
          reflowedBy(parent),
        );
        const pending =
          privatePatches.get(parentId)?.transform?.[dimension] !== undefined ||
          children.some(({ id, via }) => {
            const patch = privatePatches.get(id)?.transform;
            return (
              patch?.[position] !== undefined ||
              patch?.[dimension] !== undefined ||
              via.some(
                (groupId) =>
                  privatePatches.get(groupId)?.transform?.[position] !==
                  undefined,
              )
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
        for (const { id, transform: canonical } of children) {
          const solved =
            participantBox(projected, id, parentId)?.box ?? canonical;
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
