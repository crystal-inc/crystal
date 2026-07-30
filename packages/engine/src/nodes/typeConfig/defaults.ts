import type { ComponentConfig, NodeTypeConfig } from './types';

export const DEFAULT_NODE_TYPE_CONFIG: NodeTypeConfig = {
  accessibility: {
    role: 'img',
    exposure: 'when-visible',
  },
  hitTest: {
    outlineOnly: false,
  },
  parenting: {
    acceptsChildren: false,
    rootOnly: false,
    allowedParentTypes: null,
    scalesDescendants: true,
    constrainsChildren: true,
    boxless: false,
    autoFitsToChildren: false,
    autoFitPadding: 0,
    absorbsSiblingsOnPlace: false,
    unwrappable: false,
    selectsAsUnit: false,
    removeWhenEmpty: false,
    hoverBehavior: 'body',
  },
  geometry: {
    primitive: 'rect',
    alwaysPixelSnaps: false,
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
    showsContainerLabel: true,
  },
};

export const DEFAULT_COMPONENT_CONFIG: ComponentConfig = {
  inertContainer: false,
  autoFitsToChildren: false,
  autoFitPadding: 0,
  acceptsChildren: 'any',
  validate: null,
  allowedNodeTypes: null,
  hoverBehaviorOverride: null,
  suppressesHoverOverride: false,
};
