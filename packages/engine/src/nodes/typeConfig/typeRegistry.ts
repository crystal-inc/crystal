import { deepClone } from '../../utils/clone';
import { deepAssign, type DeepPartial } from '../../utils/merge';
import { hasComponent } from '../guards';
import { isFragmentEmpty } from '../text/predicates';
import type { NodeType } from '../types';
import { DEFAULT_NODE_TYPE_CONFIG } from './defaults';
import type { NodeTypeConfig } from './types';

export function defineNodeType(overrides: DeepPartial<NodeTypeConfig> = {}): NodeTypeConfig {
  const base = deepClone(DEFAULT_NODE_TYPE_CONFIG) as NodeTypeConfig;
  return deepAssign(base, overrides);
}

export const NODE_TYPE_CONFIG: Record<NodeType, NodeTypeConfig> = {
  frame:   defineNodeType({ parenting: { acceptsChildren: true, unwrappable: true, hoverBehavior: 'body-when-empty' }, autoLayout: { hosts: true }, creation: { clearsFillsWhenUsedAsWrapper: true }, display: { hidesChildContainerLabels: true }, ai: { layoutButton: true } }),
  rect:    defineNodeType({}),
  ellipse: defineNodeType({ geometry: { primitive: 'ellipse' } }),
  text:    defineNodeType({
    geometry: { primitive: 'none' },
    editing: { textEditable: true },
    selection: {
      hideHandles: (state) => state.isEditing,
    },
    creation: {
      clickCreateSize: { width: 0, height: 24 },
    },
    cleanup: {
      validate: (node) =>
        hasComponent(node, 'text') && isFragmentEmpty(node.components.text.doc),
    },
  }),
  line:    defineNodeType({ geometry: { primitive: 'polyline' }, creation: { mode: 'point-to-point' } }),
  arrow:   defineNodeType({ geometry: { primitive: 'polyline' }, creation: { mode: 'point-to-point' } }),
  image:   defineNodeType({}),
  path:    defineNodeType({ geometry: { primitive: 'path' } }),
  slice:   defineNodeType({
    hitTest: { outlineOnly: true },
    parenting: { rootOnly: true },
    geometry: { primitive: 'none' },
    autoLayout: { participates: false },
  }),
  section: defineNodeType({
    parenting: {
      acceptsChildren: true,
      allowedParentTypes: ['section'],
      scalesDescendants: false,
      absorbsSiblingsOnPlace: true,
      unwrappable: true,
      hoverBehavior: 'label-only',
    },
    componentSystem: {
      componentable: false,
    },
    display: {
      containerLabelFontSizePx: 12,
    },
  }),
  // Non-destructive boolean operation: a container holding the operand
  // children (which stay editable). `acceptsChildren` because operands are
  // reparented inside it; `geometry.primitive: 'path'` because the rendered
  // silhouette is path-like (the renderer computes the union/subtract/… in
  // Part B); `unwrappable` so "ungroup" releases the operands back (Figma
  // allows it). `autoLayout.participates` stays at the default `true`. The
  // creation `mode` is left at the default `'drag'` and is effectively inert —
  // a boolean_operation node is created PROGRAMMATICALLY by the boolean op,
  // never by the CreationHandler, so no handler ever dispatches on this mode.
  boolean_operation: defineNodeType({
    parenting: {
      acceptsChildren: true,
      unwrappable: true,
    },
    geometry: {
      primitive: 'path',
    },
  }),
};
