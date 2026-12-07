import {
  createNode,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import type { OwnedLocalScene, SceneGraphLike } from '@repo/engine/scene';
import { DRAG_LIFT_CARRIER } from '../../../core/PresenceProvider';

export type DragAncestorBasis = readonly Pick<
  TransformComponent,
  'rotation' | 'skew' | 'flipHorizontal'
>[];

export interface DragLift {
  readonly root: BaseNode;
  readonly parentId: string;
  readonly basis: DragAncestorBasis;
  readonly frameIds: readonly string[];
}

export function readDragAncestorBasis(
  graph: SceneGraphLike,
  id: string,
): DragAncestorBasis {
  const ancestors = graph.getAncestors(id);
  const basis: Pick<
    TransformComponent,
    'rotation' | 'skew' | 'flipHorizontal'
  >[] = [];
  for (let index = ancestors.length - 1; index >= 0; index--) {
    const { rotation, skew, flipHorizontal } =
      ancestors[index]!.components.transform;
    if (rotation || skew || flipHorizontal) {
      basis.push({ rotation, skew, flipHorizontal });
    }
  }
  return basis;
}

/**
 * Put the dragged subtree above the page without losing its inherited basis.
 * The drag's world-space centre supplies translation. The transient frames
 * supply only the linear part, with no clipping, paint, or drop hit area.
 * Sharing these ghosts lets a peer draw the same pose from any one snapshot.
 * Keeping each ancestor's own transform also preserves composed skew, which
 * can stretch a child in a way that a single node transform cannot represent.
 */
export function createDragLift(
  basis: DragAncestorBasis,
  overlay: OwnedLocalScene,
  frontIndex: string,
): DragLift | null {
  let root: BaseNode | undefined;
  let parentId: string | null = null;
  const frameIds: string[] = [];
  for (const { rotation, skew, flipHorizontal } of basis) {
    const frame = {
      ...createNode('frame', {
        transform: {
          width: 0,
          height: 0,
          rotation,
          skew: skew ?? 0,
          flipHorizontal: flipHorizontal ?? false,
        },
        appearance: { locked: true },
        fills: { fills: [] },
        children: { clipContent: false },
      }),
      name: '',
      [DRAG_LIFT_CARRIER]: true,
    };
    overlay.addGhost(
      frame,
      parentId,
      parentId === null ? frontIndex : undefined,
    );
    root ??= frame;
    frameIds.push(frame.id);
    parentId = frame.id;
  }
  return root && parentId ? { root, parentId, basis, frameIds } : null;
}
