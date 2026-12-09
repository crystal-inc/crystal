import type { AccessibleSceneRole, NodeType } from '../../src/nodes';

/**
 * Exhaustive semantic corpus — one row per canvas {@link NodeType} pinning the
 * accessible `role` and default `name` a freshly created node projects through
 * `describeAccessibleNode`.
 *
 * Shared support module (imported by `describeNode.test.ts` and the
 * compile-time exhaustiveness check in `nodeTypeCorpus.types.test.ts`). The `_`
 * prefix marks it a non-runnable support module per testing-conventions (the
 * discovery glob also only matches `*.test.ts`).
 *
 * The `satisfies` clause keeps every row well-typed; the separate
 * `Exclude<NodeType, …>` assertion in the types-test fails typecheck if a new
 * NodeType lands without a row here, so this table can never silently drift out
 * of sync with the node-type union.
 */
export const ACCESSIBILITY_NODE_CASES = [
  { type: 'frame', role: 'group', name: 'Frame' },
  { type: 'group', role: 'group', name: 'Group' },
  { type: 'rect', role: 'img', name: 'Rectangle' },
  { type: 'ellipse', role: 'img', name: 'Ellipse' },
  { type: 'polygon', role: 'img', name: 'Polygon' },
  { type: 'star', role: 'img', name: 'Star' },
  { type: 'text', role: 'img', name: 'Text' },
  { type: 'line', role: 'img', name: 'Line' },
  { type: 'arrow', role: 'img', name: 'Arrow' },
  { type: 'image', role: 'img', name: 'Image' },
  { type: 'path', role: 'img', name: 'Path' },
  { type: 'slice', role: 'img', name: 'Slice' },
  { type: 'section', role: 'group', name: 'Section' },
] as const satisfies readonly {
  type: NodeType;
  role: AccessibleSceneRole;
  name: string;
}[];
