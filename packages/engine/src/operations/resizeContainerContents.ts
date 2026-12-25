import {
  concatAffine,
  IDENTITY_AFFINE,
  invertAffine,
  scaleAffine,
  transformAffine,
} from '../geometry';
import { hasAutoLayout } from '../layout/access';
import {
  collectConstraintParticipants,
  resolveFrameConstraints,
} from '../layout/frameConstraints';
import { getParentingConfig } from '../nodes/typeConfig/accessors';
import type { BaseNode, TransformComponent } from '../nodes/types';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { applyScopeTransform } from '../selection/applyScopeTransform';
import { carrySubtrees } from '../selection/carrySubtrees';
import type { Scope } from '../selection/types';

type Size = { readonly width: number; readonly height: number };

export interface ResizeContainerContentsOptions {
  /**
   * Nodes whose box something else decides in the same write: each is left
   * alone, with everything inside it, as an editor gesture leaves a node it
   * transforms on its own.
   */
  readonly ownsBox?: (id: string) => boolean;
}

/**
 * What a container's resize does to what it holds, as the editor's resize
 * does it: a container whose resize scales its contents (a group) carries its
 * whole subtree through the one affine that takes its old box to its new one
 * (the selection pipeline's scale: `carrySubtrees` + `applyScopeTransform`); a
 * frame without auto layout reflows its children by their constraints
 * (`resolveFrameConstraints`), and every nested frame that reflow resizes
 * reflows its own; an auto-layout frame, and anything else, moves nothing.
 *
 * `next` is the container's new transform, still unwritten: the container is
 * read from `read` as it stands. The answer is one LOCAL box patch per moved
 * node, the container's own excluded. Box fields only: a path's vertices
 * follow its box through `resizeNodeGeometry`, applied by the writer to the
 * size it actually writes.
 */
export function resizeContainerContents(
  read: SceneGraphLike,
  containerId: string,
  next: TransformComponent,
  options: ResizeContainerContentsOptions = {},
): Map<string, Partial<TransformComponent>> {
  const container = read.getNode(containerId);
  if (!container) return new Map();
  const before = container.components.transform;
  if (before.width === next.width && before.height === next.height)
    return new Map();
  const leftAlone = ownedWithin(read, containerId, options.ownsBox);
  const config = getParentingConfig(container);
  if (config.resizeScalesContents)
    return scaleContents(read, container, next, leftAlone);
  if (
    config.acceptsChildren &&
    config.constrainsChildren &&
    !hasAutoLayout(container)
  )
    return reflowByConstraints(read, containerId, before, next, leftAlone);
  return new Map();
}

/** Whether `id`, or a node between it and the container, owns its box. */
function ownedWithin(
  read: SceneGraphLike,
  containerId: string,
  ownsBox: ((id: string) => boolean) | undefined,
): (id: string) => boolean {
  if (!ownsBox) return () => false;
  return (id) => {
    for (
      let current: BaseNode | undefined = read.getNode(id);
      current && current.id !== containerId;
      current = current.parentId ? read.getNode(current.parentId) : undefined
    )
      if (ownsBox(current.id)) return true;
    return false;
  };
}

/**
 * A group's resize, as `TransformInteraction`'s scale carries it: the matrix
 * that takes the group's old box to its new one, composed onto every
 * descendant through the boxes it is nested in.
 */
function scaleContents(
  read: SceneGraphLike,
  container: BaseNode,
  next: TransformComponent,
  leftAlone: (id: string) => boolean,
): Map<string, Partial<TransformComponent>> {
  const before = container.components.transform;
  const scale = scaleAffine(
    before.width === 0 ? 1 : next.width / before.width,
    before.height === 0 ? 1 : next.height / before.height,
  );
  // M · A_before = A_next · S: the box absorbs S, so the container lands
  // exactly where it is written and its interior is scaled by S.
  const matrix = concatAffine(
    concatAffine(transformAffine(next), scale),
    invertAffine(transformAffine(before)),
  );
  const own: Scope = {
    parentId: container.parentId,
    members: [{ id: container.id, transform: before }],
    carried: [],
    parentWorld: IDENTITY_AFFINE,
    bounds: {
      x: before.x,
      y: before.y,
      width: before.width,
      height: before.height,
    },
    orientation: before.rotation,
  };
  const [carried] = carrySubtrees([own], read);
  const scope: Scope = {
    ...own,
    carried: carried!.carried.filter((member) => !leftAlone(member.id)),
  };
  const patches = applyScopeTransform(scope, matrix);
  patches.delete(container.id);
  return patches;
}

/**
 * A frame's resize, as `TransformInteraction` reflows it: its participants by
 * their constraints, then every constraining frame among the moved nodes
 * whose size changed, off its new size.
 */
function reflowByConstraints(
  read: SceneGraphLike,
  frameId: string,
  before: Size,
  next: Size,
  leftAlone: (id: string) => boolean,
): Map<string, Partial<TransformComponent>> {
  const patches = new Map<string, Partial<TransformComponent>>();
  const queue: { id: string; before: Size; next: Size }[] = [
    { id: frameId, before, next },
  ];
  for (let resize = queue.shift(); resize; resize = queue.shift()) {
    const participants = collectConstraintParticipants(read, resize.id).filter(
      (participant) => !leftAlone(participant.id),
    );
    const reflowed = resolveFrameConstraints(
      { width: resize.before.width, height: resize.before.height },
      { width: resize.next.width, height: resize.next.height },
      participants,
    );
    for (const [id, patch] of reflowed) {
      if (leftAlone(id)) continue;
      patches.set(id, patch);
      if (patch.width === undefined && patch.height === undefined) continue;
      const node = read.getNode(id);
      if (!node) continue;
      const config = getParentingConfig(node);
      if (
        !config.acceptsChildren ||
        !config.constrainsChildren ||
        config.resizeScalesContents ||
        hasAutoLayout(node)
      )
        continue;
      const { width, height } = node.components.transform;
      queue.push({
        id,
        before: { width, height },
        next: { width: patch.width ?? width, height: patch.height ?? height },
      });
    }
  }
  return patches;
}
