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
  },
  editing: {
    textEditable: false,
  },
  componentSystem: {
    componentable: true,
  },
  display: {
    containerLabelFontSizePx: 11,
    hidesChildContainerLabels: false,
  },
};

export const DEFAULT_COMPONENT_CONFIG: ComponentConfig = {
  inertContainer: false,
  acceptsChildren: 'any',
  validate: null,
  hoverBehaviorOverride: null,
  suppressesHoverOverride: false,
};
