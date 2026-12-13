import { getParentingConfig } from '../nodes/typeConfig/accessors';
import type { BaseNode, TransformComponent } from '../nodes/types';
import { visitSceneHierarchy } from '../scene/visitSceneHierarchy';

type Box = Pick<TransformComponent, 'x' | 'y' | 'width' | 'height'>;

/** The reads collecting a group's contents needs. */
export interface ContentTreeReader {
  getNode(id: string): BaseNode | undefined;
  getChildIds(parentId: string): readonly string[];
}

/** A layer that scales with a group resizing as one unit. */
export interface ScaledContent {
  readonly id: string;
  /** Its LOCAL box, relative to its own parent. */
  readonly transform: Box;
}

/**
 * What scales with a group resizing as one unit: its descendants with their
 * local boxes, in hierarchy order. A frame among them is scaled like any
 * layer, but the layers inside it are not collected: the frame lays them out
 * by their own constraints once its new size is known, so each layer is
 * placed by exactly one rule.
 */
export function collectScaledContents(
  read: ContentTreeReader,
  groupId: string,
): ScaledContent[] {
  const contents: ScaledContent[] = [];
  visitSceneHierarchy(read.getChildIds(groupId), (id) => {
    const node = read.getNode(id);
    if (!node) return;
    const { x, y, width, height } = node.components.transform;
    contents.push({ id, transform: { x, y, width, height } });
    const config = getParentingConfig(node);
    return config.acceptsChildren && config.constrainsChildren
      ? undefined
      : read.getChildIds(id);
  });
  return contents;
}

/**
 * Scale each content box by the group's own resize ratio, in its local space:
 * position and size together, so the contents keep their proportions inside
 * the group.
 */
export function scaleGroupContents(
  contents: readonly ScaledContent[],
  scaleX: number,
  scaleY: number,
): Map<string, Box> {
  const patches = new Map<string, Box>();
  for (const { id, transform } of contents) {
    patches.set(id, {
      x: transform.x * scaleX,
      y: transform.y * scaleY,
      width: transform.width * scaleX,
      height: transform.height * scaleY,
    });
  }
  return patches;
}
