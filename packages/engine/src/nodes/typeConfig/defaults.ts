import type { ComponentConfig, NodeTypeConfig } from './types';

export const DEFAULT_NODE_TYPE_CONFIG: NodeTypeConfig = {
  hitTest: {
    outlineOnly: false,
  },
  parenting: {
    acceptsChildren: false,
    rootOnly: false,
    allowedParentTypes: null,
    scalesDescendants: true,
    absorbsSiblingsOnMove: false,
    unwrappable: false,
  },
  geometry: {
    primitive: 'rect',
  },
  autoLayout: {
    participates: true,
  },
  creation: {
    mode: 'drag',
    clearsFillsWhenUsedAsWrapper: false,
  },
  editing: {
    textEditable: false,
  },
};

export const DEFAULT_COMPONENT_CONFIG: ComponentConfig = {
  inertContainer: false,
  acceptsChildren: 'any',
  validate: null,
};
