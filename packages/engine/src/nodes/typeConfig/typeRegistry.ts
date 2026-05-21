import { deepClone } from '../../utils/clone';
import { deepAssign, type DeepPartial } from '../../utils/merge';
import type { NodeType } from '../types';
import { DEFAULT_NODE_TYPE_CONFIG } from './defaults';
import type { NodeTypeConfig } from './types';

export function defineNodeType(overrides: DeepPartial<NodeTypeConfig> = {}): NodeTypeConfig {
  const base = deepClone(DEFAULT_NODE_TYPE_CONFIG) as NodeTypeConfig;
  return deepAssign(base, overrides);
}

export const NODE_TYPE_CONFIG: Record<NodeType, NodeTypeConfig> = {
  frame:   defineNodeType({ parenting: { acceptsChildren: true, unwrappable: true, hoverBehavior: 'body-when-empty' }, autoLayout: { hosts: true }, creation: { clearsFillsWhenUsedAsWrapper: true }, display: { hidesChildContainerLabels: true } }),
  rect:    defineNodeType({}),
  ellipse: defineNodeType({ geometry: { primitive: 'ellipse' } }),
  text:    defineNodeType({ geometry: { primitive: 'none' }, editing: { textEditable: true } }),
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
};
