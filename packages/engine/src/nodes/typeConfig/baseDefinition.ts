import { deepClone } from '../../utils/clone';
import { deepAssign, type DeepPartial } from '../../utils/merge';
import type { NodeType } from '../types';
import type {
  CreationPropertyMemoryFor,
  NodeDefaultsDefinition,
} from './creationPropertyTypes';
import type {
  ComponentConfig,
  CreationDefinition,
  DirectCreationInteraction,
  NodeTypeDefinition,
} from './types';

export type BaseNodeTypeDefinition = Omit<
  NodeTypeDefinition<NodeType>,
  'defaults' | 'creation'
>;

type NodeTypeWithoutCreationProperties = {
  [Type in NodeType]: CreationPropertyMemoryFor<Type> extends null
    ? Type
    : never;
}[NodeType];

type NodeTypeWithCreationProperties = Exclude<
  NodeType,
  NodeTypeWithoutCreationProperties
>;

export const BASE_NODE_TYPE_DEFINITION: BaseNodeTypeDefinition = {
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
    passesConstraintsThrough: false,
    resizeScalesContents: false,
    clipsContent: true,
    boxless: false,
    autoFitsToChildren: false,
    autoFitPadding: 0,
    absorbsSiblingsOnPlace: false,
    holdsFreeStandingChildren: false,
    unwrappable: false,
    selectsAsUnit: false,
    createsSelectionScope: false,
    removeWhenEmpty: false,
    hoverBehavior: 'body',
  },
  geometry: {
    snapFrameCorners: false,
    primitive: 'rect',
    alwaysPixelSnaps: false,
    transformWritePrecision: 'rounded',
    supportsPerSideStroke: false,
  },
  exporting: {
    framing: 'node-subtree',
  },
  autoLayout: {
    participates: true,
    hosts: false,
    hostConversionTarget: null,
  },
  wrapping: {
    removesDefaultFillsWhenWrappingExistingNodes: false,
  },
  editing: {
    textEditable: false,
  },
  componentSystem: {
    componentable: true,
  },
  selection: { prefersWholeMarqueeSelection: false },
  cleanup: {},
  display: {
    containerLabelFontSizePx: 11,
    containerLabelStyle: 'text',
    hidesChildContainerLabels: false,
    showsContainerLabel: true,
  },
};

export function defineNodeType<Type extends NodeType>(
  defaults: NodeDefaultsDefinition<Type>,
  creation: CreationDefinition<Type>,
  overrides: DeepPartial<BaseNodeTypeDefinition> = {},
): NodeTypeDefinition<Type> {
  return {
    ...deepAssign(deepClone(BASE_NODE_TYPE_DEFINITION), overrides),
    defaults,
    creation,
  };
}

export function defineNodeTypeWithCreationProperties<
  Type extends NodeTypeWithCreationProperties,
>(
  defaults: NodeDefaultsDefinition<Type>,
  creation: CreationDefinition<Type>,
  overrides: DeepPartial<BaseNodeTypeDefinition> = {},
): NodeTypeDefinition<Type> {
  return defineNodeType(defaults, creation, overrides);
}

export function defineNodeTypeWithoutCreationProperties<
  Type extends NodeTypeWithoutCreationProperties,
>(
  defaults: NodeDefaultsDefinition<Type>,
  interaction: DirectCreationInteraction<Type>,
  overrides: DeepPartial<BaseNodeTypeDefinition> = {},
): NodeTypeDefinition<Type> {
  return defineNodeType(
    defaults,
    {
      interaction,
      propertyMemory: null,
    },
    overrides,
  );
}

export const DEFAULT_COMPONENT_CONFIG: ComponentConfig = {
  inertContainer: false,
  autoFitsToChildren: false,
  autoFitPadding: 0,
  constrainsChildren: true,
  reparentable: true,
  acceptsChildren: 'any',
  validate: null,
  allowedNodeTypes: null,
  hoverBehaviorOverride: null,
  suppressesHoverOverride: false,
};
