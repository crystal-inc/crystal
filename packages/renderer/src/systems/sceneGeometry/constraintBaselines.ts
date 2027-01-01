import { getParentingConfig, type BaseNode } from '@repo/engine/nodes';
import {
  collectConstraintParticipants,
  constraintFrameOf,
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

/** One received batch, as the constraint baselines read it. */
export interface ReceivedConstraintInput {
  readonly facts: readonly SceneChangeFact[];
  /** Nodes the batch created or moved under another parent. */
  readonly arrived: ReadonlySet<string>;
  /** The write the batch is only a part of (`SceneGraphCausalBatchInfo`). */
  readonly partOf?: object | undefined;
}

type BoxFields = ReadonlySet<string>;
const BOX_FIELDS: BoxFields = new Set(
  ['x', 'y', 'width', 'height'].map(transformFieldLabel),
);

function boxFieldsIn(...sets: readonly BoxFields[]): BoxFields {
  const found = new Set<string>();
  for (const field of BOX_FIELDS)
    if (sets.some((fields) => fields.has(field))) found.add(field);
  return found;
}

/** Which box fields a batch wrote, per node: all of them for one that arrived. */
function writtenBoxes(
  touches: ReadonlyMap<string, BoxFields>,
  arrived: ReadonlySet<string>,
): Map<string, BoxFields> {
  const written = new Map<string, BoxFields>();
  for (const [id, fields] of touches) {
    const box = boxFieldsIn(fields);
    if (box.size > 0) written.set(id, box);
  }
  for (const id of arrived) written.set(id, BOX_FIELDS);
  return written;
}

/**
 * The frames whose reflow a batch bears on (each written node, and the frame
 * that would reflow it), and those frames with only what the batch wrote in
 * them: a large write arrives in many parts, and none may read every layer.
 */
function writtenLayers(
  graph: SceneGraphLike,
  boxes: ReadonlyMap<string, BoxFields>,
): {
  readonly frameIds: ReadonlySet<string>;
  readonly layers: Pick<SceneGraphLike, 'getNode' | 'getChildIds'>;
} {
  const getNode = (id: string) => graph.getNode(id);
  const frameIds = new Set(boxes.keys());
  const wayDown = new Map<string, Set<string>>();
  for (const id of boxes.keys()) {
    let node = getNode(id);
    const frame = node && constraintFrameOf(node, getNode)?.frame;
    if (!frame) continue;
    frameIds.add(frame.id);
    for (
      ;
      node?.parentId && node.id !== frame.id;
      node = getNode(node.parentId)
    ) {
      const children = wayDown.get(node.parentId);
      if (children) children.add(node.id);
      else wayDown.set(node.parentId, new Set([node.id]));
    }
  }
  return {
    frameIds,
    layers: {
      getNode,
      // A group the batch wrote moves everything in it.
      getChildIds: (id) =>
        id !== null && boxes.has(id)
          ? graph.getChildIds(id)
          : [...(wayDown.get(id ?? '') ?? [])],
    },
  };
}

/** Numeric work-in-progress for private constraint axes. One branch per live
 * parent/axis; no transaction identities or histories. Incoming ambiguous child
 * axes rebase to canonical authority, never replaying the old parent delta. */
export class PendingConstraintBaselines {
  private readonly axes = new Map<string, PendingAxis>();
  /**
   * The boxes earlier parts of a write gave, by the write: a frame and the
   * layers it reflowed can arrive in different parts, in either order. Weak,
   * so a write's boxes go once nothing applies it any more.
   */
  private partedWrites = new WeakMap<object, Map<string, BoxFields>>();
  clear(): void {
    this.axes.clear();
    this.partedWrites = new WeakMap();
  }
  /** `boxes` with what the earlier parts of the same write gave, kept for its next part. */
  private withEarlierParts(
    boxes: Map<string, BoxFields>,
    write: object | undefined,
  ): ReadonlyMap<string, BoxFields> {
    if (!write) return boxes;
    const all = this.partedWrites.get(write);
    if (!all) {
      this.partedWrites.set(write, boxes);
      return boxes;
    }
    for (const [id, fields] of boxes) {
      const earlier = all.get(id);
      all.set(id, earlier ? boxFieldsIn(earlier, fields) : fields);
    }
    return all;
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
    { facts, arrived, partOf }: ReceivedConstraintInput,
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
    // A child's box written while its frame already stands at the new size, or
    // by the write that resizes the frame, is that child's answer: whether both
    // come in one batch, in two before a frame is drawn, or in parts of one
    // write, and whether the child was there before or arrives with it.
    // Remember its per-field parent extent, irrespective of publication authority.
    // Parent-only input still derives every constraint field from its old basis.
    // The children are the frame's reflow participants: a layer inside groups
    // passing constraints through is answered by the same write, in the frame's
    // space, whether the writer moved it or the group around it.
    const boxes = writtenBoxes(touches, arrived);
    const { frameIds, layers } = writtenLayers(graph, boxes);
    const written = this.withEarlierParts(boxes, partOf);
    for (const frameId of frameIds) {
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
        (dimension) => frame.components.transform[dimension] !== old[dimension],
      );
      if (resized.length === 0) continue;
      for (const participant of collectConstraintParticipants(
        // A frame resized earlier has the answers given since then already.
        boxes.has(frameId) ? graph : layers,
        frameId,
      )) {
        const fields = written.get(participant.id);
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
                written.get(groupId)?.has(transformFieldLabel(position)),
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
        const children = collectConstraintParticipants(graph, parentId);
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
