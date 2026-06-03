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
    hoverBehavior: 'body',
  },
  geometry: {
    primitive: 'rect',
  },
  autoLayout: {
    participates: true,
    hosts: false,
  },
  creation: {
    mode: 'drag',
    clearsFillsWhenUsedAsWrapper: false,
    clickCreateSize: { width: 100, height: 100 },
  },
  editing: {
    textEditable: false,
  },
  componentSystem: {
    componentable: true,
  },
  selection: {},
  cleanup: {},
  display: {
    containerLabelFontSizePx: 11,
    hidesChildContainerLabels: false,
  },
  ai: {
    layoutButton: false,
  },
};

export const DEFAULT_COMPONENT_CONFIG: ComponentConfig = {
  inertContainer: false,
  acceptsChildren: 'any',
  validate: null,
  hoverBehaviorOverride: null,
  suppressesHoverOverride: false,
};
