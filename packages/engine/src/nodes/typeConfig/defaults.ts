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
    absorbsSiblingsOnPlace: false,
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
  componentSystem: {
    componentable: true,
  },
  selection: {},
};

export const DEFAULT_COMPONENT_CONFIG: ComponentConfig = {
  inertContainer: false,
  acceptsChildren: 'any',
  validate: null,
};
