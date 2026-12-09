import type { NodeType } from '@repo/engine/nodes';
import type { CrystalNode } from './types';

export const NODE_TAGS: Readonly<Record<NodeType, string>> = {
  frame: 'Frame',
  group: 'Group',
  rect: 'Rect',
  ellipse: 'Ellipse',
  polygon: 'Polygon',
  star: 'Star',
  text: 'Text',
  line: 'Line',
  arrow: 'Arrow',
  image: 'Image',
  path: 'Path',
  slice: 'Slice',
  section: 'Section',
};

/** Component-system tags are frames carrying a marker component; the tag is derived, never stored. */
const COMPONENT_TAGS: Readonly<Record<string, NodeType>> = {
  ComponentSet: 'frame',
  Variant: 'frame',
  Instance: 'frame',
};

const TAG_TO_TYPE: ReadonlyMap<string, NodeType> = new Map([
  ...(Object.entries(NODE_TAGS) as [NodeType, string][]).map(
    ([type, tag]) => [tag, type] as const,
  ),
  ...Object.entries(COMPONENT_TAGS),
]);

export function tagForNode(node: CrystalNode): string {
  if (node.attrs.axes !== undefined || node.attrs.defaultVariant !== undefined)
    return 'ComponentSet';
  if (node.attrs.variant !== undefined) return 'Variant';
  if (node.attrs.of !== undefined) return 'Instance';
  return NODE_TAGS[node.type];
}

export function nodeTypeForTag(tag: string): NodeType | undefined {
  return TAG_TO_TYPE.get(tag);
}
