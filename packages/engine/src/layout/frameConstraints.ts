import { getParentingConfig } from '../nodes/typeConfig/accessors';
import type {
  BaseNode,
  ConstraintsComponent,
  TransformComponent,
} from '../nodes/types';
import { hasAutoLayout } from './access';
import { getNodeConstraints } from './constraints';
import {
  collectScaledContents,
  scaleGroupContents,
  type ScaledContent,
} from './scaleGroupContents';
import {
  resolveConstraints,
  type ConstraintChildInput,
  type ConstraintPatch,
} from './resolveConstraints';

/** The reads a frame's constraint reflow needs. */
export interface ConstraintTreeReader {
  getNode(id: string): BaseNode | undefined;
  getChildIds(parentId: string): readonly string[];
}

/**
 * One node a frame's resize reflows by its own constraints.
 *
 * `transform` is the participant's box in the FRAME's space, which is what its
 * constraints are measured against; `offset` is where its own parent's origin
 * sits in that space (zero for a direct child), so a resolved patch returns to
 * the parent-local box the node stores.
 */
export interface ConstraintParticipant extends ConstraintChildInput {
  /** The node's own parent: the frame, or a group passing constraints through. */
  readonly parentId: string;
  readonly offset: { readonly x: number; readonly y: number };
  /** Groups passing constraints through between the frame and this node, outermost first. */
  readonly via: readonly string[];
  /**
   * Present when the participant is a group that takes part as one unit (it is
   * turned, skewed or mirrored, so its children's boxes do not lie on the
   * frame's axes): its descendants, which scale with its box.
   */
  readonly contents?: readonly ScaledContent[];
}

const isAxisAligned = (t: TransformComponent): boolean =>
  t.rotation === 0 && (t.skew ?? 0) === 0 && t.flipHorizontal !== true;

/**
 * Whether a frame's constraints reach through this node to its children. A
 * group is transparent to them while its own axes are the frame's (no turn,
 * shear or mirror): its children then resolve against the frame directly.
 */
export function passesConstraintsThrough(node: BaseNode): boolean {
  return (
    getParentingConfig(node).passesConstraintsThrough &&
    isAxisAligned(node.components.transform)
  );
}

/**
 * The constraints a node is reflowed by: its own, else those of the nearest
 * group around it (inside its frame) that carries its own, else the default
 * top-left pin. A group's constraints therefore apply to every child that
 * does not set its own.
 */
export function resolveNodeConstraints(
  node: BaseNode,
  getNode: (id: string) => BaseNode | undefined,
): ConstraintsComponent {
  for (let current: BaseNode | undefined = node; current;) {
    if (current.components.constraints) return getNodeConstraints(current);
    const parent: BaseNode | undefined = current.parentId
      ? getNode(current.parentId)
      : undefined;
    if (!parent || !passesConstraintsThrough(parent)) break;
    current = parent;
  }
  return getNodeConstraints(node);
}

/**
 * The frame whose resize reflows `node` by its constraints: its parent, or
 * through groups passing constraints through, the nearest container above
 * them. `null` when that container does not constrain its children (a
 * section, a turned group) or the node is a root. Also returns the
 * container's direct child on the way (the node itself, or its outermost
 * group), which is what an auto-layout frame decides participation by.
 */
export function constraintFrameOf(
  node: BaseNode,
  getNode: (id: string) => BaseNode | undefined,
): { readonly frame: BaseNode; readonly child: BaseNode } | null {
  let child = node;
  for (;;) {
    const parent = child.parentId ? getNode(child.parentId) : undefined;
    if (!parent) return null;
    if (passesConstraintsThrough(parent)) {
      child = parent;
      continue;
    }
    const config = getParentingConfig(parent);
    return config.acceptsChildren && config.constrainsChildren
      ? { frame: parent, child }
      : null;
  }
}

/**
 * Whether a constraining frame reflows its direct `child` by constraints: an
 * auto-layout frame places its flow children itself and reflows only its
 * absolute ones.
 */
export function reflowsByConstraints(
  frame: BaseNode,
  child: BaseNode,
): boolean {
  return (
    !hasAutoLayout(frame) ||
    child.components.layoutChild?.participation === 'absolute'
  );
}

/**
 * The nodes a frame's resize reflows by their own constraints: its children,
 * and through any group passing constraints through, that group's children in
 * its place (nested groups included), each with the constraints
 * {@link resolveNodeConstraints} gives it. The frame's DIRECT children
 * take part as {@link reflowsByConstraints} says.
 */
export function collectConstraintParticipants(
  read: ConstraintTreeReader,
  frameId: string,
): ConstraintParticipant[] {
  const participants: ConstraintParticipant[] = [];
  const frame = read.getNode(frameId);
  if (!frame) return participants;
  const accepts = (child: BaseNode) => reflowsByConstraints(frame, child);
  const visit = (
    parentId: string,
    offset: { x: number; y: number },
    via: readonly string[],
    inherited: ConstraintsComponent | undefined,
  ): void => {
    for (const id of read.getChildIds(parentId)) {
      const node = read.getNode(id);
      if (!node || (parentId === frameId && !accepts(node))) continue;
      const t = node.components.transform;
      const own = node.components.constraints;
      const constraints = own
        ? getNodeConstraints(node)
        : (inherited ?? getNodeConstraints(node));
      if (passesConstraintsThrough(node)) {
        visit(
          id,
          { x: offset.x + t.x, y: offset.y + t.y },
          [...via, id],
          own ? constraints : inherited,
        );
        continue;
      }
      participants.push({
        id,
        parentId,
        offset,
        via,
        transform: {
          x: offset.x + t.x,
          y: offset.y + t.y,
          width: t.width,
          height: t.height,
        },
        constraints,
        ...(getParentingConfig(node).passesConstraintsThrough
          ? { contents: collectScaledContents(read, id) }
          : {}),
      });
    }
  };
  visit(frameId, { x: 0, y: 0 }, [], undefined);
  return participants;
}

/**
 * Return a frame-space patch to the participant's own parent, and add the
 * scaled contents of a participant that resizes as one unit.
 */
export function localizeConstraintPatch(
  participant: ConstraintParticipant,
  patch: ConstraintPatch,
  into: Map<string, ConstraintPatch>,
): void {
  const local: ConstraintPatch = { ...patch };
  if (local.x !== undefined) local.x -= participant.offset.x;
  if (local.y !== undefined) local.y -= participant.offset.y;
  into.set(participant.id, local);
  if (!participant.contents) return;
  const { width, height } = participant.transform;
  const scaleX =
    patch.width === undefined || width === 0 ? 1 : patch.width / width;
  const scaleY =
    patch.height === undefined || height === 0 ? 1 : patch.height / height;
  if (scaleX === 1 && scaleY === 1) return;
  for (const [id, box] of scaleGroupContents(
    participant.contents,
    scaleX,
    scaleY,
  ))
    into.set(id, box);
}

/**
 * Reflow a frame's participants from its OLD to its NEW size. Each patch is in
 * the participant's own parent space and carries only the keys that change;
 * a participant resizing as one unit also patches its scaled contents.
 */
export function resolveFrameConstraints(
  oldSize: { width: number; height: number },
  newSize: { width: number; height: number },
  participants: readonly ConstraintParticipant[],
): Map<string, ConstraintPatch> {
  const result = new Map<string, ConstraintPatch>();
  const byId = new Map(participants.map((p) => [p.id, p]));
  for (const [id, patch] of resolveConstraints(oldSize, newSize, participants))
    localizeConstraintPatch(byId.get(id)!, patch, result);
  return result;
}
